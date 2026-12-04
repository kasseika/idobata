/**
 * テーマの作成・編集フォーム
 *
 * 「基本情報」（タイトル・説明・タグ）と「公開設定」（ステータス・最小寄与人数）を区分に分けて表示し、
 * 画面下に固定した保存バーの「作成」「更新」ボタンでまとめて保存する。
 * 新規作成では「AIパイプライン」（ステージ別のモデルとプロンプト）の区分も表示し、テーマと一緒に作成する。
 * 保存に成功すると、編集ではテーマ一覧へ戻り、新規作成では作成したテーマの編集画面の「設定」タブを開く。
 * 新規作成では「参考資料（任意）」の区分で資料を選べる。作成時には送らず、設定タブへ引き渡す（issue #236）。
 * 参考資料の API はテーマIDを必要とするため、添付は設定タブの参考資料パネルが行う。
 * 意見募集中のテーマへの添付には変更理由が要るため、資料を選べるのは下書きで作成するときだけとする。
 *
 * 注意: 編集ではAIパイプラインを扱わない。テーマ編集ページの「AIパイプライン」タブで別に保存するため、
 *       更新のときにパイプライン設定を送ると、タブで保存した新しい設定を古い値で上書きしてしまう。
 *       最小寄与人数は、保存済みのステータスが下書きの間だけ編集できる。
 */
import { X } from "lucide-react";
import React, { useState, useEffect, useId } from "react";
import type { ChangeEvent, FC, FormEvent, ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { apiClient } from "../../services/api/apiClient";
import { ApiErrorType } from "../../services/api/apiError";
import type {
  CreateThemePayload,
  Theme,
  ThemeStatus,
  UpdateThemePayload,
} from "../../services/api/types";
import { isValidMinContributors } from "../../utils/minContributors";
import { THEME_STATUS_LABELS } from "../../utils/themeStatus";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import MinContributorsField from "./MinContributorsField";
import PipelineConfigEditor from "./PipelineConfigEditor";
import {
  ACCEPTED_THEME_DOCUMENT_EXTENSIONS,
  findThemeDocumentProblem,
  toPendingThemeDocumentsState,
} from "./pendingThemeDocuments";
import { usePipelineConfig } from "./usePipelineConfig";

/** 保存済みのステータスから遷移できる次のステータス */
const ALLOWED_NEXT_STATUSES: Record<ThemeStatus, ThemeStatus[]> = {
  draft: ["active"],
  active: ["closed"],
  closed: ["archived"],
  archived: ["closed"],
};

/** ステータスの選択欄の横に出す説明 */
const STATUS_DESCRIPTIONS: Record<ThemeStatus, string> = {
  draft: "下書き：すべての設定を編集できます",
  active:
    "公開中：AIパイプラインと最小寄与人数はロックされています（AIパイプラインは緊急修正で変更できます）",
  closed: "終了：AIパイプラインと最小寄与人数はロックされています",
  archived:
    "アーカイブ：完全に非公開の状態です。一般ユーザーからはアクセスできません",
};

interface FormSectionProps {
  /** 区分の見出し */
  title: string;
  /** 見出しの下に出す補足説明（省略可） */
  description?: string;
  children: ReactNode;
}

/**
 * フォームの区分（基本情報・公開設定・AIパイプライン）を、同じ見た目の枠で囲む
 *
 * 見出しの大きさと余白を区分の間でそろえ、どこからどこまでが一つの区分かを分かるようにする。
 */
const FormSection: FC<FormSectionProps> = ({
  title,
  description,
  children,
}) => (
  <section className="rounded-lg border border-border p-4 sm:p-6">
    <h2 className="text-lg font-semibold">{title}</h2>
    {description && (
      <p className="text-muted-foreground text-sm mt-1">{description}</p>
    )}
    <div className="mt-4">{children}</div>
  </section>
);

interface ThemeFormProps {
  theme?: Theme;
  isEdit?: boolean;
  /**
   * フォームの区分の後ろ、保存バーの前に置く区分（参考資料など）
   *
   * 注意: ここに置いた区分はフォームの外にあり、「作成」「更新」では保存されない。
   *       その場で API を呼び出す区分だけを置くこと。
   */
  afterSections?: ReactNode;
}

const ThemeForm: FC<ThemeFormProps> = ({
  theme,
  isEdit = false,
  afterSections,
}) => {
  const navigate = useNavigate();
  // 保存バーのボタンはフォームの外にあるため、form 属性でこのフォームに結び付ける
  const formId = useId();
  const [formData, setFormData] = useState<
    CreateThemePayload | UpdateThemePayload
  >({
    title: "",
    description: "",
    status: "draft",
    tags: [],
    minContributors: null,
    embeddingModel: undefined,
  });
  // 保存済みステータス（未保存の formData.status と分離して管理）
  const [savedStatus, setSavedStatus] = useState<ThemeStatus>(
    theme?.status ?? "draft"
  );
  const [tagInput, setTagInput] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  // 新規作成で選んだ参考資料。作成時には送らず、作成後の設定タブへ引き渡す（issue #236）
  const [documentFiles, setDocumentFiles] = useState<File[]>([]);
  // ファイル入力は値を直接空にできないため、key を変えて作り直す
  const [documentInputKey, setDocumentInputKey] = useState(0);
  // AIパイプラインは新規作成のときだけ扱う。編集では既定値も読み込まない
  const pipeline = usePipelineConfig(undefined, { enabled: !isEdit });

  useEffect(() => {
    if (isEdit && theme) {
      setFormData({
        title: theme.title,
        description: theme.description || "",
        status: theme.status || "draft",
        tags: theme.tags || [],
        minContributors: theme.minContributors ?? null,
        embeddingModel: theme.embeddingModel,
      });
      setSavedStatus(theme.status ?? "draft");
    }
  }, [isEdit, theme]);

  const handleChange = (
    e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    const { name, value, type } = e.target;

    setFormData((prev) => ({
      ...prev,
      [name]:
        type === "checkbox" ? (e.target as HTMLInputElement).checked : value,
    }));

    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: "" }));
    }
  };

  /**
   * タグ入力欄でEnterキーまたはカンマが押されたときにタグを追加する
   */
  const handleTagKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addTag();
    }
  };

  /**
   * formDataからタグ配列を型安全に取得するヘルパー
   */
  const getTags = (): string[] => formData.tags ?? [];

  /**
   * タグ入力欄の値をタグとして追加する
   * setFormDataのfunctional updaterパターンを使用してstale stateを防ぐ
   */
  const addTag = () => {
    const trimmed = tagInput.trim().replace(/,$/, "");
    if (!trimmed) return;
    if (trimmed.length > 50) {
      setErrors((prev) => ({
        ...prev,
        tagInput: "タグは50文字以内で入力してください",
      }));
      return;
    }
    setErrors((prev) => ({ ...prev, tagInput: "" }));
    setFormData((prev) => {
      const prevTags = prev.tags ?? [];
      if (prevTags.includes(trimmed)) return prev;
      return { ...prev, tags: [...prevTags, trimmed] };
    });
    setTagInput("");
  };

  /**
   * 指定インデックスのタグを削除する
   * setFormDataのfunctional updaterパターンを使用してstale stateを防ぐ
   */
  const removeTag = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      tags: (prev.tags ?? []).filter((_, i) => i !== index),
    }));
  };

  const validate = (): boolean => {
    const newErrors: Record<string, string> = {};

    if (!formData.title) {
      newErrors.title = "タイトルは必須です";
    }

    // 不正な最小寄与人数はフィールド側でエラー表示しているため、送信だけを止める
    if (!isValidMinContributors(formData.minContributors ?? null)) {
      newErrors.minContributors = "最小寄与人数が不正です";
    }

    // テーマだけ作られて資料の添付が失敗するのを防ぐため、添付できない資料があれば作成を止める
    const problems = documentFiles.flatMap((file) => {
      const problem = findThemeDocumentProblem(file);
      return problem === null ? [] : [`${file.name}: ${problem}`];
    });
    if (problems.length > 0) {
      newErrors.documentFiles = [
        "添付できない資料があります。外してから作成してください。",
        ...problems,
      ].join("\n");
    } else if (documentFiles.length > 0 && formData.status !== "draft") {
      // 意見募集中のテーマへの添付には変更理由が要るため、資料を一緒に添付できるのは下書きだけとする
      newErrors.documentFiles =
        "参考資料を一緒に添付できるのは、下書きで作成するときだけです。資料を外すか、ステータスを下書きにしてください。";
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    if (!validate()) {
      return;
    }

    setIsSubmitting(true);

    // 編集ではパイプライン設定を送らない（ファイル冒頭の注意を参照）
    const result =
      isEdit && theme
        ? await apiClient.updateTheme(theme._id, formData)
        : await apiClient.createTheme({
            // validate() で title の存在確認済み。?? "" で型安全にマッピングする
            title: formData.title ?? "",
            description: formData.description,
            status: formData.status,
            customPrompt: formData.customPrompt,
            tags: formData.tags,
            // デフォルト値と同一の項目を除外して正規化する
            pipelineConfig: pipeline.toPayload(),
            minContributors: formData.minContributors,
            embeddingModel: formData.embeddingModel,
          });

    result.match(
      (savedTheme) => {
        if (isEdit) {
          navigate("/themes");
          return;
        }
        // 新規作成では、作成したテーマの設定タブを開き、選んだ参考資料を引き渡す。
        // 参考資料の API はテーマIDを必要とするため、添付は設定タブの参考資料パネルが行う
        navigate(`/themes/${savedTheme._id}?tab=settings`, {
          state: toPendingThemeDocumentsState(documentFiles),
        });
      },
      (error) => {
        console.error("Form submission error:", error);

        if (error.type === ApiErrorType.VALIDATION_ERROR) {
          setErrors({ form: error.message });
        } else {
          alert(`エラーが発生しました: ${error.message}`);
        }
      }
    );

    setIsSubmitting(false);
  };

  return (
    <div className="max-w-8xl space-y-6">
      <form id={formId} onSubmit={handleSubmit} className="space-y-6">
        {errors.form && (
          <div className="bg-destructive/20 text-destructive-foreground p-4 rounded mb-4">
            {errors.form}
          </div>
        )}

        <FormSection title="基本情報">
          <div className="mb-4">
            <label
              htmlFor="title"
              className="block text-foreground font-medium mb-2"
            >
              タイトル
              <span className="text-destructive ml-1">*</span>
            </label>
            <Input
              id="title"
              name="title"
              value={formData.title as string}
              onChange={handleChange}
              className={errors.title ? "border-destructive" : ""}
            />
            {errors.title && (
              <p className="text-destructive text-sm mt-1">{errors.title}</p>
            )}
          </div>

          <div className="mb-4">
            <label
              htmlFor="description"
              className="block text-foreground font-medium mb-2"
            >
              説明
            </label>
            <textarea
              id="description"
              name="description"
              value={formData.description}
              onChange={handleChange}
              className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring"
              rows={4}
            />
          </div>

          <div>
            <label
              htmlFor="tagInput"
              className="block text-foreground font-medium mb-2"
            >
              タグ
              <span className="text-muted-foreground ml-1 text-sm">
                (省略可)
              </span>
            </label>
            <div className="flex gap-2 mb-2">
              <Input
                id="tagInput"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={handleTagKeyDown}
                onBlur={addTag}
                placeholder="タグを入力してEnterまたはカンマで追加"
                className="flex-1"
                maxLength={50}
              />
            </div>
            {errors.tagInput && (
              <p className="text-destructive text-sm mt-1">{errors.tagInput}</p>
            )}
            {getTags().length > 0 && (
              <div className="flex flex-wrap gap-1">
                {getTags().map((tag, index) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 border bg-primary-100 text-primary-800 rounded-full px-2 py-0.5 text-sm"
                  >
                    {tag}
                    <button
                      type="button"
                      onClick={() => removeTag(index)}
                      className="text-primary-600 hover:text-primary-900"
                      aria-label={`タグ「${tag}」を削除`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </FormSection>

        <FormSection
          title="公開設定"
          description="ステータスを変えると、保存した時点で参加者からの見え方が変わります。"
        >
          <div className="mb-4">
            <label
              htmlFor="status"
              className="block text-foreground font-medium mb-2"
            >
              ステータス
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <select
                id="status"
                name="status"
                value={(formData as UpdateThemePayload).status ?? "draft"}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    status: e.target.value as ThemeStatus,
                  }))
                }
                className="h-10 px-3 py-2 border border-input rounded-md bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {/* 保存済みステータス（現在）を先頭に固定表示 */}
                <option value={savedStatus}>
                  {THEME_STATUS_LABELS[savedStatus]}（現在）
                </option>
                {/* 遷移可能な次のステータス */}
                {ALLOWED_NEXT_STATUSES[savedStatus].map((s) => (
                  <option key={s} value={s}>
                    {THEME_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
              <p className="text-muted-foreground text-sm">
                {STATUS_DESCRIPTIONS[savedStatus]}
              </p>
            </div>
          </div>

          {/* 最小寄与人数 k は下書きの間だけ設定できる（保存済みステータスで判定する） */}
          <MinContributorsField
            value={formData.minContributors ?? null}
            onChange={(minContributors) =>
              setFormData((prev) => ({ ...prev, minContributors }))
            }
            isLocked={savedStatus !== "draft"}
          />
        </FormSection>

        {!isEdit && (
          <FormSection
            title="参考資料（任意）"
            description="ここでは資料を選ぶだけです。テーマを作成すると設定タブが開き、選んだ資料を自動で添付します。資料から文字を取り出した後、ソースガイドの生成が始まります。下書きで作成するときだけ選べます。"
          >
            <label
              htmlFor="documentFiles"
              className="block text-foreground font-medium mb-2"
            >
              添付する資料
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                key={documentInputKey}
                id="documentFiles"
                type="file"
                multiple
                accept={ACCEPTED_THEME_DOCUMENT_EXTENSIONS}
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []);
                  // ブラウザによっては、ダイアログを取り消すと空の選択で change が起きる。
                  // そのときに選んでいた資料を黙って消さないよう、何もしない
                  if (picked.length === 0) return;
                  // 続けて選んだ資料は、前に選んだ資料に加える。選んだ資料は下の一覧に出すため、
                  // 入力欄は作り直して空にする（最後に選んだ分だけが入力欄に残ると紛らわしいため）
                  setDocumentFiles((prev) => [...prev, ...picked]);
                  setDocumentInputKey((key) => key + 1);
                  setErrors((prev) => ({ ...prev, documentFiles: "" }));
                }}
                className="text-sm"
              />
              {documentFiles.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setDocumentFiles([]);
                    setDocumentInputKey((key) => key + 1);
                    setErrors((prev) => ({ ...prev, documentFiles: "" }));
                  }}
                >
                  選んだ資料を外す
                </Button>
              )}
            </div>
            {documentFiles.length > 0 && (
              <ul
                aria-label="選んだ資料"
                className="mt-2 list-disc pl-6 text-sm"
              >
                {documentFiles.map((file, index) => (
                  // 同じ名前のファイルを重ねて選んでもキーが衝突しないよう、位置も含める
                  <li key={`${index}-${file.name}`}>{file.name}</li>
                ))}
              </ul>
            )}
            {errors.documentFiles && (
              <p
                className="text-destructive text-sm mt-1 whitespace-pre-line"
                role="alert"
              >
                {errors.documentFiles}
              </p>
            )}
          </FormSection>
        )}

        {!isEdit && (
          <FormSection
            title="AIパイプライン"
            description="各AIステージで使用するモデルとプロンプトをテーマ単位でカスタマイズできます。デフォルト値が入力済みなので、変えたい箇所だけ編集してください。作成後もテーマ編集の「AIパイプライン」タブで変更できます。"
          >
            {/* 新規作成のテーマは下書きのため、常に編集できる */}
            <PipelineConfigEditor pipeline={pipeline} isLocked={false} />
          </FormSection>
        )}
      </form>

      {afterSections}

      {/* 保存バー。区分が縦に長くても押せるよう、画面下に固定する */}
      <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-3 border-t bg-background py-3">
        {isEdit && (
          <p className="mr-auto text-sm text-muted-foreground">
            「更新」で保存されるのは、基本情報と公開設定です。
          </p>
        )}
        <Button
          type="button"
          variant="secondary"
          onClick={() => navigate("/themes")}
        >
          キャンセル
        </Button>
        <Button type="submit" form={formId} disabled={isSubmitting}>
          {isSubmitting ? "送信中..." : isEdit ? "更新" : "作成"}
        </Button>
      </div>
    </div>
  );
};

export default ThemeForm;
