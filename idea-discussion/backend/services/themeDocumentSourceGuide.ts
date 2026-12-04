/**
 * 参考資料のソースガイドの生成（issue #200）
 *
 * 目的: テーマの参考資料ごとに、参加者向けの要約と主なトピック（ソースガイド）を LLM で生成して保存する。
 * 仕様: - モデルとプロンプトはテーマのパイプライン設定（source_guide ステージ）から解決し、
 *         管理者に外させない指示（SOURCE_GUIDE_INSTRUCTION）を常に加える
 *       - 出力の形を検証し、違えば生成の失敗として記録する（空や壊れたソースガイドを公開しない）
 *       - 保存は、生成を始めたときの版（sourceGuideRevision）のままの資料にだけ行う。生成中にテキストや
 *         ソースガイドが変更された場合（テキストが元に戻った場合も含む）は、結果も失敗も書き込まない
 * 注意: 生成には数秒かかるため、API は scheduleSourceGuideGeneration で起動して応答を待たない。
 *       失敗は資料の sourceGuideStatus（failed）とログで知らせる。
 */
import { SOURCE_GUIDE_INSTRUCTION } from "../constants/defaultPrompts.js";
import { parseThemeDocumentSourceGuide } from "../constants/themeDocuments.js";
import ThemeDocument from "../models/ThemeDocument.js";
import { callLLM } from "./llmService.js";
import { resolveStageConfig } from "./pipelineConfigService.js";

/** ソースガイドを生成する資料 */
interface SourceGuideTarget {
  themeId: string;
  documentId: string;
  fileName: string;
  /** 生成に使うテキスト */
  text: string;
  /** 生成を始めたときの版。保存時に、資料の版がこれと同じであることを確かめる */
  sourceGuideRevision: number;
}

/**
 * 生成を始めたときの版のままの資料にだけ、更新を書き込む
 */
const updateIfCurrentRevision = (
  target: SourceGuideTarget,
  set: Record<string, unknown>
) =>
  ThemeDocument.findOneAndUpdate(
    {
      _id: target.documentId,
      themeId: target.themeId,
      sourceGuideRevision: target.sourceGuideRevision,
    },
    { $set: set }
  ).lean();

/**
 * 資料のソースガイドを生成して保存する
 *
 * 失敗しても例外は送出せず、資料を生成の失敗（failed）として記録する。
 */
export const generateSourceGuide = async (
  target: SourceGuideTarget
): Promise<void> => {
  try {
    const { model, prompt } = await resolveStageConfig(
      target.themeId,
      "source_guide"
    );
    const output = await callLLM(
      [
        { role: "system", content: `${prompt}\n\n${SOURCE_GUIDE_INSTRUCTION}` },
        {
          role: "user",
          content: `<参考資料 資料名="${target.fileName}">\n${target.text}\n</参考資料>`,
        },
      ],
      true,
      model
    );

    const sourceGuide = parseThemeDocumentSourceGuide(output);
    if (sourceGuide === null) {
      console.error(
        "[SourceGuide] 出力の形が正しくありません: themeId=%s documentId=%s",
        target.themeId,
        target.documentId
      );
      await updateIfCurrentRevision(target, { sourceGuideStatus: "failed" });
      return;
    }

    await updateIfCurrentRevision(target, {
      sourceGuide,
      sourceGuideStatus: "ready",
    });
  } catch (error) {
    console.error(
      "[SourceGuide] 生成に失敗しました: themeId=%s documentId=%s",
      target.themeId,
      target.documentId,
      error
    );
    await updateIfCurrentRevision(target, { sourceGuideStatus: "failed" });
  }
};

/**
 * ソースガイドの生成を起動する（完了を待たない）
 *
 * 注意: 呼び出し元は、資料の sourceGuideStatus を generating にしてから呼ぶこと。
 */
export const scheduleSourceGuideGeneration = (
  target: SourceGuideTarget
): void => {
  setTimeout(() => {
    generateSourceGuide(target).catch((error) => {
      // 失敗の記録（failed への更新）自体に失敗した場合。資料は generating のまま残るため、管理者が再生成する
      console.error(
        "[SourceGuide] 生成の失敗を記録できませんでした: themeId=%s documentId=%s",
        target.themeId,
        target.documentId,
        error
      );
    });
  }, 0);
};
