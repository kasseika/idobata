/**
 * テーマの新規作成ページ
 *
 * 作り方を2つから選ぶ（issue #201）。
 * - 空から作る: タイトル・説明などを自分で入力して作る（ThemeForm）
 * - 資料から作る: 参考資料を選んで、仮の名前のテーマを作る（ThemeFromDocumentsForm）。
 *   設定は作成後の設定タブで、資料から AI に下書きを作らせる
 * 最初は「空から作る」を選んだ状態にする（今までの作成画面と同じ見え方にするため）。
 */
import { useState } from "react";
import type { FC } from "react";
import ThemeForm from "../components/theme/ThemeForm";
import ThemeFromDocumentsForm from "../components/theme/ThemeFromDocumentsForm";

/** 作り方の選択肢。並び順は画面に表示する順と同じ */
const CREATION_MODES = [
  {
    value: "blank",
    label: "空から作る",
    description: "設定を自分で入力して作ります。",
  },
  {
    value: "documents",
    label: "資料から作る",
    description:
      "参考資料を選んで作り、編集画面で資料から設定の下書きを AI に作らせます。",
  },
] as const;

type CreationMode = (typeof CREATION_MODES)[number]["value"];

const ThemeCreate: FC = () => {
  const [mode, setMode] = useState<CreationMode>("blank");

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">新規テーマ作成</h1>

      <fieldset className="mb-6">
        <legend className="font-medium mb-2">作り方</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {CREATION_MODES.map((option) => (
            <label
              key={option.value}
              className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-4 has-[:checked]:border-primary"
            >
              <input
                type="radio"
                name="creationMode"
                value={option.value}
                checked={mode === option.value}
                onChange={() => setMode(option.value)}
                className="mt-1"
              />
              <span>
                <span className="block font-semibold">{option.label}</span>
                <span className="block text-sm text-muted-foreground">
                  {option.description}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {mode === "blank" ? <ThemeForm /> : <ThemeFromDocumentsForm />}
    </div>
  );
};

export default ThemeCreate;
