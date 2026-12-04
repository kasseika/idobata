/**
 * 「資料から作る」の作成フォーム（issue #201）
 *
 * 参考資料を選んで「作成」を押すと、仮のタイトル（「無題のテーマ」）で下書きのテーマを作り、
 * その編集画面の設定タブを開いて、選んだ資料を引き渡す。添付は設定タブの参考資料パネルが行う（issue #236 と同じ仕組み）。
 * タイトル・説明・タグは、資料を添付した後に設定タブの「AIで下書きを作る」で作る。
 *
 * 注意: テーマだけ作られて資料が添付されないのを防ぐため、資料を選んでいない・添付できない資料があるときは作成しない。
 *       中身が空のテーマを自動で消すことはしない。不要になったテーマは、テーマ一覧から管理者が削除する。
 *       作成中は資料を変えられないようにし、作成中かどうかを onSubmittingChange で呼び出し側に知らせる
 *       （呼び出し側は、作成中に作り方を切り替えられないようにする）。
 */
import { useEffect, useState } from "react";
import type { FC, FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { apiClient } from "../../services/api/apiClient";
import { Button } from "../ui/button";
import PendingThemeDocumentsField from "./PendingThemeDocumentsField";
import {
  describeThemeDocumentProblems,
  toPendingThemeDocumentsState,
} from "./pendingThemeDocuments";

interface ThemeFromDocumentsFormProps {
  /** 作成中かどうかが変わったときに呼ぶ */
  onSubmittingChange?: (isSubmitting: boolean) => void;
}

const ThemeFromDocumentsForm: FC<ThemeFromDocumentsFormProps> = ({
  onSubmittingChange,
}) => {
  const navigate = useNavigate();
  const [documentFiles, setDocumentFiles] = useState<File[]>([]);
  // 資料の欄に出すエラー（資料を選んでいない・添付できない資料がある）
  const [documentError, setDocumentError] = useState("");
  // テーマを作れなかったときのエラー
  const [submitError, setSubmitError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    onSubmittingChange?.(isSubmitting);
  }, [isSubmitting, onSubmittingChange]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError("");

    if (documentFiles.length === 0) {
      setDocumentError("参考資料を1つ以上選んでください。");
      return;
    }
    const problems = describeThemeDocumentProblems(documentFiles);
    if (problems !== null) {
      setDocumentError(problems);
      return;
    }

    setIsSubmitting(true);
    const result = await apiClient.createUntitledTheme();
    result.match(
      (theme) => {
        navigate(`/themes/${theme._id}?tab=settings`, {
          state: toPendingThemeDocumentsState(documentFiles),
        });
      },
      (error) => {
        console.error("Failed to create untitled theme:", error);
        setSubmitError(error.message);
        setIsSubmitting(false);
      }
    );
  };

  return (
    <form onSubmit={handleSubmit} className="max-w-8xl space-y-6">
      {submitError && (
        <div
          className="bg-destructive/20 text-destructive-foreground p-4 rounded"
          role="alert"
        >
          {submitError}
        </div>
      )}

      <section className="rounded-lg border border-border p-4 sm:p-6">
        <h2 className="text-lg font-semibold">参考資料</h2>
        <p className="text-muted-foreground text-sm mt-1">
          資料を選んで作成すると、仮の名前「無題のテーマ」で下書きのテーマを作り、設定タブで資料を添付します。添付が終わったら、設定タブの「AIで下書きを作る」で、資料から設定の下書きを作れます。
        </p>
        <div className="mt-4">
          <PendingThemeDocumentsField
            files={documentFiles}
            onFilesChange={(files) => {
              setDocumentFiles(files);
              setDocumentError("");
            }}
            error={documentError}
            disabled={isSubmitting}
          />
        </div>
      </section>

      {/* 保存バー。ThemeForm と同じく画面下に固定する */}
      <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-3 border-t bg-background py-3">
        <Button
          type="button"
          variant="secondary"
          onClick={() => navigate("/themes")}
        >
          キャンセル
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? "送信中..." : "作成"}
        </Button>
      </div>
    </form>
  );
};

export default ThemeFromDocumentsForm;
