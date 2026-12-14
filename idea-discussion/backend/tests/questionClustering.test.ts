/**
 * クラスタから重要論点を作るための純粋な処理のテスト（issue #277）
 *
 * 目的: 次の3つの処理を確かめる。
 *       - firstSentence: 課題文の最初の1文を切り出す（経緯の説明を埋め込みから外すため）
 *       - selectClusterCandidates: 下限（書き手の人数か意見の件数）に満たないクラスタを外し、
 *         代表的な意見を書き手が重ならないように選ぶ
 *       - parseClusterQuestions: LLM の応答に、候補ごとにちょうど1つの論点があることを検証する
 * 前提: DB・LLM は使わない。課題 ID と書き手は架空のものを使う。
 */
import { describe, expect, test } from "vitest";
import {
  firstSentence,
  parseClusterQuestions,
  selectClusterCandidates,
} from "../services/questionClustering.js";

describe("firstSentence", () => {
  test("最初の句点までを返す", () => {
    expect(
      firstSentence(
        "バスの本数が少なく通院に困る。この課題は、ユーザーが通院の話をした際に述べたものである。"
      )
    ).toBe("バスの本数が少なく通院に困る。");
  });

  test("句点が無ければ全文を返す", () => {
    expect(firstSentence("バスの本数が少ない")).toBe("バスの本数が少ない");
  });
});

describe("selectClusterCandidates", () => {
  /** 課題 ID → 書き手。problem-9 は書き手が分からない（インポート由来など） */
  const authorIds = new Map([
    ["problem-1", "user-山田"],
    ["problem-2", "user-山田"],
    ["problem-3", "user-佐藤"],
    ["problem-4", "user-鈴木"],
    ["problem-5", "user-田中"],
    ["problem-6", "user-田中"],
  ]);

  test("書き手が k 人未満のクラスタは候補にしない", () => {
    const candidates = selectClusterCandidates(
      [
        // 書き手3人（山田・佐藤・鈴木）
        {
          label: 0,
          memberIds: ["problem-1", "problem-2", "problem-3", "problem-4"],
        },
        // 書き手1人（田中）と、書き手が分からない課題
        { label: 1, memberIds: ["problem-5", "problem-6", "problem-9"] },
      ],
      authorIds,
      { kind: "writers", min: 3 }
    );

    expect(candidates.map((c) => c.label)).toEqual([0]);
    expect(candidates[0].writerCount).toBe(3);
    expect(candidates[0].problemIds).toEqual([
      "problem-1",
      "problem-2",
      "problem-3",
      "problem-4",
    ]);
  });

  test("書き手が分からない課題は、書き手の人数に数えない", () => {
    const candidates = selectClusterCandidates(
      [{ label: 0, memberIds: ["problem-5", "problem-9"] }],
      authorIds,
      { kind: "writers", min: 2 }
    );

    expect(candidates).toEqual([]);
  });

  test("代表の意見は並び順（重心に近い順）に、同じ書き手を重ねずに選ぶ", () => {
    const candidates = selectClusterCandidates(
      [
        {
          label: 0,
          memberIds: ["problem-1", "problem-2", "problem-3", "problem-4"],
        },
      ],
      authorIds,
      { kind: "writers", min: 1 },
      2
    );

    // problem-2 は problem-1 と同じ山田さんの意見なので飛ばす。上限2件なので problem-4 は入らない
    expect(candidates[0].representativeIds).toEqual(["problem-1", "problem-3"]);
  });

  test("候補は書き手の多い順に並ぶ", () => {
    const candidates = selectClusterCandidates(
      [
        { label: 0, memberIds: ["problem-5"] },
        { label: 1, memberIds: ["problem-1", "problem-3", "problem-4"] },
      ],
      authorIds,
      { kind: "writers", min: 1 }
    );

    expect(candidates.map((c) => c.label)).toEqual([1, 0]);
  });

  test("意見の件数で数えるときは、同じ書き手の意見も書き手が分からない意見も1件ずつ数え、N 件未満のクラスタは候補にしない", () => {
    const candidates = selectClusterCandidates(
      [
        // 意見3件（書き手は田中さん1人と、書き手が分からない意見）
        { label: 0, memberIds: ["problem-5", "problem-6", "problem-9"] },
        // 意見2件（書き手2人）
        { label: 1, memberIds: ["problem-3", "problem-4"] },
      ],
      authorIds,
      { kind: "opinions", min: 3 }
    );

    expect(candidates.map((c) => c.label)).toEqual([0]);
    expect(candidates[0].writerCount).toBe(1);
  });
});

describe("parseClusterQuestions", () => {
  const validQuestion = (clusterId: number) => ({
    clusterId,
    question: `どうすれば論点${clusterId}を解決できるか？`,
    tagLine: `論点${clusterId}`,
    tags: ["交通"],
  });

  test("候補ごとの論点を、候補の label で引けるようにする", () => {
    const questions = parseClusterQuestions(
      { questions: [validQuestion(2), validQuestion(0)] },
      [0, 2]
    );

    expect(questions.get(0)?.question).toBe("どうすれば論点0を解決できるか？");
    expect(questions.get(2)?.tags).toEqual(["交通"]);
  });

  test("論点が無い候補があれば例外にする", () => {
    expect(() =>
      parseClusterQuestions({ questions: [validQuestion(0)] }, [0, 2])
    ).toThrow();
  });

  test("同じ候補に論点が2つあれば例外にする", () => {
    expect(() =>
      parseClusterQuestions(
        { questions: [validQuestion(0), validQuestion(0)] },
        [0]
      )
    ).toThrow();
  });

  test("候補に無い clusterId の論点があれば例外にする", () => {
    expect(() =>
      parseClusterQuestions(
        { questions: [validQuestion(0), validQuestion(5)] },
        [0]
      )
    ).toThrow();
  });

  test("2つの候補に同じ文の論点があれば例外にする（片方の根拠が保存で失われるため）", () => {
    expect(() =>
      parseClusterQuestions(
        {
          questions: [
            validQuestion(0),
            {
              ...validQuestion(1),
              question: "どうすれば論点0を解決できるか？",
            },
          ],
        },
        [0, 1]
      )
    ).toThrow();
  });

  test("論点の文が空なら例外にする", () => {
    expect(() =>
      parseClusterQuestions(
        { questions: [{ ...validQuestion(0), question: "  " }] },
        [0]
      )
    ).toThrow();
  });

  test("questions 配列が無い応答は例外にする", () => {
    expect(() => parseClusterQuestions({ result: [] }, [0])).toThrow();
  });
});
