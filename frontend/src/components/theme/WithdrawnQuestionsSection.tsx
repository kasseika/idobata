/**
 * 管理者が取り下げた重要論点のセクション（issue #272）
 *
 * テーマ詳細ページの重要論点の下に、取り下げた論点を「論点の文・取り下げの理由・取り下げた日付」とともに並べる。
 * 取り下げた論点のページは読むだけで、新しい会話や「気になる」はできない。
 * 取り下げた論点が無いとき（テーマが見せない設定のときを含む）は何も表示しない。
 */
import { Ban } from "lucide-react";
import { Link } from "../../contexts/MockContext";
import { formatWithdrawalDate } from "../../lib/questionWithdrawal";
import type { WithdrawnQuestion } from "../../types";
import SectionHeading from "../common/SectionHeading";
import { Card, CardContent, CardTitle } from "../ui/card";

interface WithdrawnQuestionsSectionProps {
  themeId: string;
  /** 取り下げた論点（テーマ詳細の API の withdrawnQuestions） */
  questions: WithdrawnQuestion[];
}

const WithdrawnQuestionsSection = ({
  themeId,
  questions,
}: WithdrawnQuestionsSectionProps) => {
  if (questions.length === 0) {
    return null;
  }

  return (
    <div className="mb-8">
      <SectionHeading
        title={`管理者が取り下げた論点（${questions.length}件）`}
      />
      <p className="text-base text-muted-foreground mb-4">
        管理者が取り下げた論点です。これまでの内容は閲覧できますが、新しい会話や「気になる」はできません。
      </p>
      <ul className="space-y-4">
        {questions.map((question) => (
          <li key={question._id}>
            <Link
              to={`/themes/${themeId}/questions/${question._id}`}
              className="block"
            >
              <Card className="bg-muted/40 hover:shadow-md transition-all duration-200">
                <CardContent className="p-4">
                  <CardTitle className="font-semibold text-lg mb-2 text-muted-foreground">
                    {question.tagLine ?? question.questionText}
                  </CardTitle>
                  {question.tagLine && (
                    <p className="text-base text-muted-foreground mb-3">
                      {question.questionText}
                    </p>
                  )}
                  <p className="flex items-start gap-1 text-base text-zinc-800">
                    <Ban
                      className="h-4 w-4 mt-1 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span>
                      {formatWithdrawalDate(question.withdrawal.withdrawnAt)}
                      に取り下げ。理由: {question.withdrawal.reason}
                    </span>
                  </p>
                </CardContent>
              </Card>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default WithdrawnQuestionsSection;
