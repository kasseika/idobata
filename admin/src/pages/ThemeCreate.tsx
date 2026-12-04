/**
 * テーマの新規作成ページ
 *
 * 作り方を2つから選ぶ（issue #201）。
 * - 空から作る: タイトル・説明などを自分で入力して作る（ThemeForm）
 * - 資料から作る: 参考資料を選んで、仮の名前のテーマを作る（ThemeFromDocumentsForm）。
 *   設定は作成後の設定タブで、資料から AI に下書きを作らせる
 * 最初は「空から作る」を選んだ状態にする（今までの作成画面と同じ見え方にするため）。
 *
 * 注意: - 両方のフォームを常に描画し、選ばれていない方は hidden で隠す。
 *         切り替えのたびに描画し直すと、入力した内容や選んだ資料が消えてしまうため
 *       - 作成中は作り方を切り替えられないようにする。作成が終わると作ったテーマの画面へ移るため、
 *         切り替えた先で入力した内容が失われるのを防ぐ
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
  // どちらかのフォームが作成中か。フォームが onSubmittingChange で知らせてくる
  const [isSubmitting, setIsSubmitting] = useState(false);

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">新規テーマ作成</h1>

      <fieldset className="mb-6" disabled={isSubmitting}>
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

      <section aria-label="空から作る" hidden={mode !== "blank"}>
        <ThemeForm onSubmittingChange={setIsSubmitting} />
      </section>
      <section aria-label="資料から作る" hidden={mode !== "documents"}>
        <ThemeFromDocumentsForm onSubmittingChange={setIsSubmitting} />
      </section>
    </div>
  );
};

export default ThemeCreate;
