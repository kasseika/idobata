/**
 * テーマ編集ページの「AIパイプライン」タブ
 *
 * テーマのステージごとのモデルとプロンプトを編集し、このタブの「AIパイプラインを保存」で保存する。
 * 保存するのはパイプライン設定だけで、「設定」タブの内容（タイトル・ステータス等）は送らない。
 *
 * 注意: 編集できるのは、保存済みのステータスが下書きのテーマだけである。
 *       公開中のテーマは、各欄の「緊急修正」から理由を添えて変更する（理由はログに残り、透明性ページで公開される）。
 *       終了・アーカイブのテーマは変更できない。
 */
import React, { useState } from "react";
import type { FC } from "react";
import { apiClient } from "../../services/api/apiClient";
import type {
  EmergencyUpdatePipelineConfigPayload,
  Theme,
} from "../../services/api/types";
import { THEME_STATUS_LABELS } from "../../utils/themeStatus";
import { Button } from "../ui/button";
import ModelOptions from "./ModelOptions";
import PipelineConfigEditor from "./PipelineConfigEditor";
import type { PipelineField } from "./PipelineConfigEditor";
import { usePipelineConfig } from "./usePipelineConfig";

/** 保存・緊急修正の結果として、タブの上部に出すお知らせ */
type Notice =
  | { kind: "success"; text: string }
  | { kind: "error"; text: string };

/** 緊急修正のモーダルで編集中の内容 */
interface EmergencyDraft {
  stageId: string;
  field: PipelineField;
  newValue: string;
  reason: string;
}

interface ThemePipelinePanelProps {
  /** 編集するテーマ。status は保存済みのステータスとして扱う */
  theme: Theme;
}

const ThemePipelinePanel: FC<ThemePipelinePanelProps> = ({ theme }) => {
  const pipeline = usePipelineConfig(theme.pipelineConfig);
  // ステータスが未設定のテーマは下書きとして扱う（ThemeForm と同じ扱い）
  const savedStatus = theme.status ?? "draft";
  const isLocked = savedStatus !== "draft";
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [emergencyDraft, setEmergencyDraft] = useState<EmergencyDraft | null>(
    null
  );
  const [emergencyError, setEmergencyError] = useState<string | null>(null);

  const handleSave = async () => {
    setIsSaving(true);
    setNotice(null);
    const result = await apiClient.updateTheme(theme._id, {
      pipelineConfig: pipeline.toPayload(),
    });
    if (result.isErr()) {
      console.error("Failed to save pipeline config:", result.error);
      setNotice({
        kind: "error",
        text: "AIパイプライン設定の保存に失敗しました。",
      });
    } else {
      setNotice({
        kind: "success",
        text: "AIパイプライン設定を保存しました。",
      });
    }
    setIsSaving(false);
  };

  /** 緊急修正のモーダルを、いまの値を入れた状態で開く */
  const openEmergencyModal = (stageId: string, field: PipelineField) => {
    setEmergencyError(null);
    setEmergencyDraft({
      stageId,
      field,
      newValue: pipeline.config[stageId]?.[field] ?? "",
      reason: "",
    });
  };

  const handleEmergencySubmit = async () => {
    if (!emergencyDraft) return;
    const payload: EmergencyUpdatePipelineConfigPayload = {
      stageId: emergencyDraft.stageId,
      reason: emergencyDraft.reason,
      ...(emergencyDraft.field === "model"
        ? { model: emergencyDraft.newValue }
        : { prompt: emergencyDraft.newValue }),
    };

    const result = await apiClient.emergencyUpdatePipelineConfig(
      theme._id,
      payload
    );
    if (result.isErr()) {
      console.error("Failed to apply emergency update:", result.error);
      // モーダルを開いたまま、入力をやり直せるようにする
      setEmergencyError(`緊急修正に失敗しました: ${result.error.message}`);
      return;
    }

    pipeline.replaceWithSaved(result.value.pipelineConfig ?? {});
    setNotice({
      kind: "success",
      text: "緊急修正が完了しました。変更はログに記録されました。",
    });
    setEmergencyDraft(null);
  };

  const fieldLabel =
    emergencyDraft?.field === "model" ? "モデル" : "プロンプト";

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold">AIパイプライン</h2>
        <p className="text-sm text-muted-foreground mt-1">
          各AIステージで使用するモデルとプロンプトをテーマ単位でカスタマイズできます。デフォルト値が入力済みなので、変えたい箇所だけ編集してください。
        </p>
      </div>

      {isLocked && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
          <p className="text-amber-800 text-sm">
            ステータスが「{THEME_STATUS_LABELS[savedStatus]}
            」のため、AIパイプライン設定（プロンプト・モデル）は編集できません。
            {savedStatus === "active" &&
              " 変更が必要な場合は各ステージの「緊急修正」ボタンを使用してください。"}
          </p>
        </div>
      )}

      {notice?.kind === "success" && (
        <output className="block p-3 rounded-lg bg-success/20 text-success-foreground text-sm">
          {notice.text}
        </output>
      )}
      {notice?.kind === "error" && (
        <p className="p-3 rounded-lg bg-destructive/20 text-sm" role="alert">
          {notice.text}
        </p>
      )}

      <PipelineConfigEditor
        pipeline={pipeline}
        isLocked={isLocked}
        onEmergencyEdit={
          savedStatus === "active" ? openEmergencyModal : undefined
        }
      />

      {!isLocked && (
        <div className="flex justify-end border-t pt-4">
          <Button type="button" onClick={handleSave} disabled={isSaving}>
            {isSaving ? "保存中..." : "AIパイプラインを保存"}
          </Button>
        </div>
      )}

      {emergencyDraft && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-background border border-border rounded-lg p-6 max-w-lg w-full mx-4 shadow-lg">
            <h3 className="text-lg font-semibold mb-2">緊急修正</h3>
            <p className="text-sm text-muted-foreground mb-4">
              公開中テーマの{fieldLabel}
              を変更します。変更理由はログに記録され、透明性ページで公開されます。
            </p>
            <div className="mb-4">
              <label
                htmlFor="emergencyNewValue"
                className="block text-sm font-medium mb-1"
              >
                新しい{fieldLabel}
                <span className="text-destructive ml-1">*</span>
              </label>
              {emergencyDraft.field === "model" ? (
                <select
                  id="emergencyNewValue"
                  value={emergencyDraft.newValue}
                  onChange={(e) =>
                    setEmergencyDraft({
                      ...emergencyDraft,
                      newValue: e.target.value,
                    })
                  }
                  className="w-full h-10 px-3 py-2 border border-input rounded-md bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <ModelOptions currentModel={emergencyDraft.newValue} />
                </select>
              ) : (
                <textarea
                  id="emergencyNewValue"
                  value={emergencyDraft.newValue}
                  onChange={(e) =>
                    setEmergencyDraft({
                      ...emergencyDraft,
                      newValue: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring text-sm"
                  rows={6}
                  placeholder="新しいプロンプトを入力"
                />
              )}
            </div>
            <div className="mb-4">
              <label
                htmlFor="emergencyReason"
                className="block text-sm font-medium mb-1"
              >
                変更理由
                <span className="text-destructive ml-1">*</span>
              </label>
              <textarea
                id="emergencyReason"
                value={emergencyDraft.reason}
                onChange={(e) =>
                  setEmergencyDraft({
                    ...emergencyDraft,
                    reason: e.target.value,
                  })
                }
                className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring text-sm"
                rows={3}
                placeholder="例: プロンプトの誤字を修正"
              />
            </div>
            {emergencyError && (
              <p className="mb-4 text-sm text-destructive" role="alert">
                {emergencyError}
              </p>
            )}
            <div className="flex gap-2 justify-end">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setEmergencyDraft(null)}
              >
                キャンセル
              </Button>
              <Button
                type="button"
                onClick={handleEmergencySubmit}
                disabled={
                  !emergencyDraft.reason.trim() ||
                  !emergencyDraft.newValue.trim()
                }
              >
                修正を適用
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ThemePipelinePanel;
