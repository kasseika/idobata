/**
 * 重要論点をクラスタリングから作る方式（フラグ CLUSTERED_QUESTION_GENERATION）のテスト（issue #277）
 *
 * 目的: フラグが true のとき、generateSharpQuestions が次のように動くことを確かめる。
 *       - 課題の最初の1文を、テーマの埋め込みモデルと固定の種で python-service に渡してクラスタに分ける
 *       - テーマに最小寄与人数 k があれば、書き手が k 人未満のクラスタからは論点を作らない（書き手の特定を防ぐ。issue #146）
 *       - k が無ければ、意見が3件未満のクラスタからは論点を作らない。インポートした意見も数える
 *       - 候補ごとの代表の意見を1回の LLM 呼び出しで渡し、論点を下書きとして保存する
 *       - 論点の sourceProblemIds に、クラスタに属する課題を記録する
 *       - LLM の応答が候補と合わなければ、1件も保存しない
 *       - 論点を作れなかったときは例外を投げ、管理画面に失敗を伝える（既存の方式はログに残すだけ）
 *       フラグが false のときは、既存の方式のまま動くことも確かめる。
 * 前提: DB・python-service・LLM・リンキングはモックする。課題と書き手は架空のものを使う。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const THEME_ID = "650000000000000000000001";

/** 架空のテーマの課題。最初の1文のあとに、抽出時に付く経緯の説明がある */
const PROBLEMS = [
  {
    _id: "650000000000000000000101",
    statement:
      "バスの本数が少なく通院に困る。この課題は、ユーザーが通院の話をした際に述べたものである。",
    sourceType: "chat",
    sourceOriginId: "650000000000000000000201",
  },
  {
    _id: "650000000000000000000102",
    statement: "夕方の便がなく買い物に行けない。",
    sourceType: "chat",
    sourceOriginId: "650000000000000000000202",
  },
  {
    _id: "650000000000000000000103",
    statement: "乗り継ぎの待ち時間が長い。",
    sourceType: "chat",
    sourceOriginId: "650000000000000000000203",
  },
  {
    _id: "650000000000000000000104",
    statement: "運賃が高く通学の負担が重い。",
    sourceType: "chat",
    sourceOriginId: "650000000000000000000204",
  },
  {
    _id: "650000000000000000000105",
    statement: "運賃の割引が分かりにくい。",
    sourceType: "chat",
    sourceOriginId: "650000000000000000000205",
  },
];

/** 課題 ID → 書き手。本数の話題は3人、運賃の話題は2人 */
const AUTHOR_IDS = new Map([
  ["650000000000000000000101", "user-山田"],
  ["650000000000000000000102", "user-佐藤"],
  ["650000000000000000000103", "user-鈴木"],
  ["650000000000000000000104", "user-田中"],
  ["650000000000000000000105", "user-高橋"],
]);

const themeFindById = vi.fn();
vi.mock("../models/Theme.js", () => ({
  default: {
    findById: (...args: unknown[]) => ({
      select: () => ({ lean: () => themeFindById(...args) }),
    }),
  },
}));
vi.mock("../models/Problem.js", () => ({
  default: {
    find: vi.fn(() => ({ lean: vi.fn().mockResolvedValue(PROBLEMS) })),
  },
}));
vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    findOneAndUpdate: vi.fn().mockResolvedValue({
      _id: "650000000000000000000011",
    }),
  },
}));
vi.mock("../services/embedding/embeddingService.js", () => ({
  clusterProblems: vi.fn(),
}));
vi.mock("../services/minContributorsService.js", () => ({
  resolveAuthorIds: vi.fn(),
}));
vi.mock("../services/llmService.js", () => ({
  callLLM: vi.fn(),
}));
vi.mock("../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn().mockResolvedValue({
    model: "google/gemini-3.8-flash",
    prompt: "クラスタごとに重要論点を作ってください。",
  }),
}));
vi.mock("../workers/linkingWorker.js", () => ({
  linkQuestionToAllItems: vi.fn(),
}));

import SharpQuestion from "../models/SharpQuestion.js";
import { clusterProblems } from "../services/embedding/embeddingService.js";
import { callLLM } from "../services/llmService.js";
import { resolveAuthorIds } from "../services/minContributorsService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";
import { CLUSTERING_SEED } from "../services/questionClustering.js";
import { generateSharpQuestions } from "../workers/questionGenerator.js";

/** python-service が返す、2つの話題のクラスタ（並びは重心に近い順） */
const TWO_CLUSTERS = {
  nClusters: 2,
  seed: 0,
  clusters: [
    {
      label: 0,
      memberIds: [
        "650000000000000000000102",
        "650000000000000000000101",
        "650000000000000000000103",
      ],
    },
    {
      label: 1,
      memberIds: ["650000000000000000000104", "650000000000000000000105"],
    },
  ],
};

/** 保存に渡した $setOnInsert を取り出す */
const savedInserts = () =>
  vi
    .mocked(SharpQuestion.findOneAndUpdate)
    .mock.calls.map(
      (call) =>
        (call[1] as unknown as { $setOnInsert: Record<string, unknown> })
          .$setOnInsert
    );

/** 保存に渡した $addToSet の根拠の課題を取り出す */
const savedAddedSourceProblemIds = () =>
  vi.mocked(SharpQuestion.findOneAndUpdate).mock.calls.map(
    (call) =>
      (
        call[1] as unknown as {
          $addToSet?: { sourceProblemIds?: { $each: string[] } };
        }
      ).$addToSet?.sourceProblemIds?.$each
  );

describe("generateSharpQuestions（クラスタリングの方式）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CLUSTERED_QUESTION_GENERATION", "true");
    themeFindById.mockResolvedValue({
      minContributors: null,
      embeddingModel: "openai/text-embedding-3-small",
    });
    vi.mocked(clusterProblems).mockResolvedValue(TWO_CLUSTERS);
    vi.mocked(resolveAuthorIds).mockResolvedValue(AUTHOR_IDS);
    vi.mocked(callLLM).mockResolvedValue({
      questions: [
        {
          clusterId: 0,
          question: "どうすれば、通院や買い物に使えるバスの便を保てるか？",
          tagLine: "暮らしを支える便",
          tags: ["本数"],
        },
      ],
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("課題の最初の1文を、テーマの埋め込みモデルと固定の種でクラスタに分ける", async () => {
    await generateSharpQuestions(THEME_ID);

    expect(clusterProblems).toHaveBeenCalledWith(
      [
        {
          id: "650000000000000000000101",
          text: "バスの本数が少なく通院に困る。",
        },
        {
          id: "650000000000000000000102",
          text: "夕方の便がなく買い物に行けない。",
        },
        { id: "650000000000000000000103", text: "乗り継ぎの待ち時間が長い。" },
        {
          id: "650000000000000000000104",
          text: "運賃が高く通学の負担が重い。",
        },
        { id: "650000000000000000000105", text: "運賃の割引が分かりにくい。" },
      ],
      "openai/text-embedding-3-small",
      CLUSTERING_SEED
    );
  });

  test("保存した論点の ID を返す（issue #293）", async () => {
    // 前提: 書き手3人以上のクラスタは1つで、その論点が ID 650000000000000000000011 で保存される
    const savedIds = await generateSharpQuestions(THEME_ID);

    expect(savedIds).toEqual(["650000000000000000000011"]);
  });

  test("論点の保存にすべて失敗したときは、例外を投げる（issue #293）", async () => {
    vi.mocked(SharpQuestion.findOneAndUpdate).mockRejectedValueOnce(
      new Error("DB への接続が切れました")
    );

    await expect(generateSharpQuestions(THEME_ID)).rejects.toThrow();
  });

  test("テーマに埋め込みモデルの設定が無ければ、既定のモデルを使う", async () => {
    themeFindById.mockResolvedValue({ minContributors: null });

    await generateSharpQuestions(THEME_ID);

    expect(vi.mocked(clusterProblems).mock.calls[0][1]).toBe(
      "openai/text-embedding-3-small"
    );
  });

  test("最小寄与人数の設定が無ければ、意見3件以上のクラスタだけを論点にし、根拠の課題を記録して下書きで保存する", async () => {
    await generateSharpQuestions(THEME_ID);

    expect(resolveStageConfig).toHaveBeenCalledWith(
      THEME_ID,
      "question_generation_cluster"
    );
    // LLM には、意見3件の「本数」のクラスタだけを渡す（運賃は2件なので渡さない）
    const prompt = vi.mocked(callLLM).mock.calls[0][0][1].content;
    expect(prompt).toContain("夕方の便がなく買い物に行けない。");
    expect(prompt).not.toContain("運賃が高く通学の負担が重い。");

    expect(savedInserts()).toEqual([
      expect.objectContaining({
        questionText: "どうすれば、通院や買い物に使えるバスの便を保てるか？",
        tagLine: "暮らしを支える便",
        tags: ["本数"],
        status: "draft",
      }),
    ]);
    // 根拠の課題は $addToSet で足す。同じ文の論点がすでにあっても、根拠が失われない
    expect(savedAddedSourceProblemIds()).toEqual([
      [
        "650000000000000000000102",
        "650000000000000000000101",
        "650000000000000000000103",
      ],
    ]);
  });

  test("テーマの最小寄与人数が2なら、書き手2人のクラスタも論点にする", async () => {
    themeFindById.mockResolvedValue({
      minContributors: 2,
      embeddingModel: "openai/text-embedding-3-small",
    });
    vi.mocked(callLLM).mockResolvedValue({
      questions: [
        {
          clusterId: 0,
          question: "どうすれば便を保てるか？",
          tagLine: "便",
          tags: [],
        },
        {
          clusterId: 1,
          question: "どうすれば運賃の負担を軽くできるか？",
          tagLine: "運賃",
          tags: [],
        },
      ],
    });

    await generateSharpQuestions(THEME_ID);

    expect(savedInserts().map((insert) => insert.questionText)).toEqual([
      "どうすれば便を保てるか？",
      "どうすれば運賃の負担を軽くできるか？",
    ]);
  });

  test("LLM の応答に論点が欠けた候補があれば、1件も保存せず、管理者に失敗を伝えるため例外を投げる", async () => {
    themeFindById.mockResolvedValue({ minContributors: 2 });
    // 候補は2つあるのに、論点は1つしか返ってこない

    await expect(generateSharpQuestions(THEME_ID)).rejects.toThrow();

    expect(SharpQuestion.findOneAndUpdate).not.toHaveBeenCalled();
  });

  test("最小寄与人数の設定が無ければ、書き手が分からない課題（インポート由来）だけでも論点を作る", async () => {
    vi.mocked(resolveAuthorIds).mockResolvedValue(new Map());

    await generateSharpQuestions(THEME_ID);

    expect(savedInserts().map((insert) => insert.questionText)).toEqual([
      "どうすれば、通院や買い物に使えるバスの便を保てるか？",
    ]);
    // 書き手が分からないグループに「書き手 0 人」と書くと LLM に誤った情報を渡すため、書き手の人数は書かない
    const prompt = vi.mocked(callLLM).mock.calls[0][0][1].content;
    expect(prompt).toContain("課題 3 件");
    expect(prompt).not.toContain("書き手 0 人");
  });

  test("最小寄与人数が設定されていれば、書き手が k 人以上のクラスタが無いとき、LLM を呼ばず、理由を添えて例外を投げる", async () => {
    themeFindById.mockResolvedValue({ minContributors: 3 });
    // 書き手が1人も分からない（インポート由来の課題だけのテーマなど）
    vi.mocked(resolveAuthorIds).mockResolvedValue(new Map());

    await expect(generateSharpQuestions(THEME_ID)).rejects.toThrow(
      "書き手が3人以上"
    );

    expect(callLLM).not.toHaveBeenCalled();
    expect(SharpQuestion.findOneAndUpdate).not.toHaveBeenCalled();
  });

  test("最小寄与人数の設定が無く、意見が3件以上のクラスタが無ければ、LLM を呼ばず、理由を添えて例外を投げる", async () => {
    vi.mocked(clusterProblems).mockResolvedValue({
      nClusters: 3,
      seed: 0,
      clusters: [
        {
          label: 0,
          memberIds: ["650000000000000000000101", "650000000000000000000102"],
        },
        { label: 1, memberIds: ["650000000000000000000103"] },
        {
          label: 2,
          memberIds: ["650000000000000000000104", "650000000000000000000105"],
        },
      ],
    });

    await expect(generateSharpQuestions(THEME_ID)).rejects.toThrow(
      "意見が3件以上"
    );

    expect(callLLM).not.toHaveBeenCalled();
    expect(SharpQuestion.findOneAndUpdate).not.toHaveBeenCalled();
  });

  test("テーマの最小寄与人数が不正な値なら、書き手の特定を防ぐ設定を黙って外さないよう、例外を投げる", async () => {
    themeFindById.mockResolvedValue({ minContributors: 1 });

    await expect(generateSharpQuestions(THEME_ID)).rejects.toThrow(
      "最小寄与人数"
    );

    expect(callLLM).not.toHaveBeenCalled();
    expect(SharpQuestion.findOneAndUpdate).not.toHaveBeenCalled();
  });

  test("python-service がクラスタに分けられなかった（課題が少ないなど）ときは、例外をそのまま伝える", async () => {
    vi.mocked(clusterProblems).mockRejectedValue(
      new Error("Request failed with status code 400")
    );

    await expect(generateSharpQuestions(THEME_ID)).rejects.toThrow(
      "Request failed with status code 400"
    );

    expect(callLLM).not.toHaveBeenCalled();
    expect(SharpQuestion.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe("generateSharpQuestions（フラグが false のとき）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CLUSTERED_QUESTION_GENERATION", "false");
    vi.mocked(callLLM).mockResolvedValue({
      questions: [
        {
          question: "どうすれば、バスの便を保てるか？",
          tagLine: "便",
          tags: [],
        },
      ],
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("既存の方式（課題の全件を1回の LLM 呼び出しに渡す）で生成し、クラスタリングは呼ばない", async () => {
    await generateSharpQuestions(THEME_ID);

    expect(clusterProblems).not.toHaveBeenCalled();
    expect(resolveStageConfig).toHaveBeenCalledWith(
      THEME_ID,
      "question_generation"
    );
    expect(savedInserts().map((insert) => insert.questionText)).toEqual([
      "どうすれば、バスの便を保てるか？",
    ]);
  });
});
