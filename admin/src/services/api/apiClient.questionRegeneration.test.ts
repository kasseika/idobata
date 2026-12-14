/**
 * apiClient の重要論点の作り直し・公開時の取り下げのテスト（issue #293）
 *
 * 目的: 管理画面から、作り直しの結果を受け取り、公開と同時に古い論点を取り下げられることを検証する。
 *       - generateQuestions は、保存した論点の数と、置き換えた古い下書きの数を返すこと
 *       - publishQuestion は、取り下げる論点を指定したときだけ、その ID と理由をボディで送ること
 *       - publishQuestion は、取り下げに失敗した論点の ID を返すこと
 * 前提: fetch はモックする。
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "./apiClient";

afterEach(() => {
  vi.unstubAllGlobals();
});

const THEME_ID = "650000000000000000000001";
const DRAFT_QUESTION_ID = "650000000000000000000011";
const PUBLISHED_QUESTION_ID = "650000000000000000000012";

/** 指定した JSON を 200 で返す fetch のモックを登録する */
const stubFetchResponding = (body: unknown) => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

describe("apiClient.generateQuestions", () => {
  test("テーマの生成 API を呼び、保存した論点の数と置き換えた古い下書きの数を返す", async () => {
    const fetchMock = stubFetchResponding({
      message: "Sharp questions regenerated successfully.",
      savedCount: 6,
      replacedDraftCount: 4,
    });

    const result = await apiClient.generateQuestions(THEME_ID);

    expect(String(fetchMock.mock.calls[0][0])).toMatch(
      new RegExp(`/api/themes/${THEME_ID}/generate-questions$`)
    );
    expect(result._unsafeUnwrap()).toMatchObject({
      savedCount: 6,
      replacedDraftCount: 4,
    });
  });
});

describe("apiClient.publishQuestion", () => {
  test("取り下げる論点を指定すると、その ID と理由をボディで送り、取り下げに失敗した論点を返す", async () => {
    const fetchMock = stubFetchResponding({
      message: "Question published successfully",
      failedWithdrawalQuestionIds: [PUBLISHED_QUESTION_ID],
    });

    const result = await apiClient.publishQuestion(
      THEME_ID,
      DRAFT_QUESTION_ID,
      { questionIds: [PUBLISHED_QUESTION_ID], reason: "論点を作り直したため" }
    );

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(
      new RegExp(
        `/api/themes/${THEME_ID}/questions/${DRAFT_QUESTION_ID}/publish$`
      )
    );
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      withdrawQuestionIds: [PUBLISHED_QUESTION_ID],
      withdrawalReason: "論点を作り直したため",
    });
    expect(result._unsafeUnwrap().failedWithdrawalQuestionIds).toEqual([
      PUBLISHED_QUESTION_ID,
    ]);
  });

  test("取り下げる論点を指定しなければ、ボディを送らない", async () => {
    const fetchMock = stubFetchResponding({
      message: "Question published successfully",
      failedWithdrawalQuestionIds: [],
    });

    await apiClient.publishQuestion(THEME_ID, DRAFT_QUESTION_ID);

    expect(fetchMock.mock.calls[0][1].body).toBeUndefined();
  });
});
