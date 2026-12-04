/**
 * 作成画面で参考資料を選ぶ欄（issue #236, #201）
 *
 * 作成画面の2つの入口（「空から作る」の参考資料の区分と「資料から作る」）で使う。
 * ここでは資料を選ぶだけで、添付は作成後に開く設定タブの参考資料パネルが行う（pendingThemeDocuments.ts を参照）。
 * - 続けて選ぶと、前に選んだ資料に加える
 * - ダイアログを取り消しても、選んだ資料を消さない
 * - 選んだ資料は一覧で表示し、「選んだ資料を外す」でまとめて外せる
 *
 * 注意: 選んだ資料と、添付できない理由の判定は呼び出し側が持つ。この欄は表示と選択の操作だけを受け持つ。
 *       作成中は disabled にして、資料を変えられないようにすること（作成の完了時に引き渡す資料と、表示がずれないため）。
 */
import { useId, useState } from "react";
import type { FC } from "react";
import { Button } from "../ui/button";
import { ACCEPTED_THEME_DOCUMENT_EXTENSIONS } from "./pendingThemeDocuments";

interface PendingThemeDocumentsFieldProps {
  /** 選んだ資料 */
  files: File[];
  /** 選んだ資料が変わったときに呼ぶ。外したときは空の配列を渡す */
  onFilesChange: (files: File[]) => void;
  /** 欄の下に出すエラー（なければ表示しない） */
  error?: string;
  /** true のとき、資料の選択と「選んだ資料を外す」をできなくする */
  disabled?: boolean;
}

const PendingThemeDocumentsField: FC<PendingThemeDocumentsFieldProps> = ({
  files,
  onFilesChange,
  error,
  disabled = false,
}) => {
  const inputId = useId();
  // ファイル入力は値を直接空にできないため、key を変えて作り直す
  const [inputKey, setInputKey] = useState(0);

  return (
    <div>
      <label
        htmlFor={inputId}
        className="block text-foreground font-medium mb-2"
      >
        添付する資料
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <input
          key={inputKey}
          id={inputId}
          type="file"
          multiple
          disabled={disabled}
          accept={ACCEPTED_THEME_DOCUMENT_EXTENSIONS}
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? []);
            // ブラウザによっては、ダイアログを取り消すと空の選択で change が起きる。
            // そのときに選んでいた資料を黙って消さないよう、何もしない
            if (picked.length === 0) return;
            // 続けて選んだ資料は、前に選んだ資料に加える。選んだ資料は下の一覧に出すため、
            // 入力欄は作り直して空にする（最後に選んだ分だけが入力欄に残ると紛らわしいため）
            onFilesChange([...files, ...picked]);
            setInputKey((key) => key + 1);
          }}
          className="text-sm"
        />
        {files.length > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => {
              onFilesChange([]);
              setInputKey((key) => key + 1);
            }}
          >
            選んだ資料を外す
          </Button>
        )}
      </div>
      {files.length > 0 && (
        <ul aria-label="選んだ資料" className="mt-2 list-disc pl-6 text-sm">
          {files.map((file, index) => (
            // 同じ名前のファイルを重ねて選んでもキーが衝突しないよう、位置も含める
            <li key={`${index}-${file.name}`}>{file.name}</li>
          ))}
        </ul>
      )}
      {error && (
        <p
          className="text-destructive text-sm mt-1 whitespace-pre-line"
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  );
};

export default PendingThemeDocumentsField;
