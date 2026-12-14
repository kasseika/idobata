/**
 * 重要論点生成ワーカー
 *
 * 目的: テーマの課題から LLM を使用して HMW 形式の重要論点を生成し、DB に保存する。
 * 方式: 環境変数 CLUSTERED_QUESTION_GENERATION で切り替える（issue #277）。
 *       - false（既定）: 課題の全件を1回の LLM 呼び出しに渡し、論点を作る（ステージ question_generation）
 *       - true: 課題の最初の1文を python-service でクラスタに分け、下限を満たすクラスタごとに
 *         論点を1つ作る（ステージ question_generation_cluster）。下限は、テーマに最小寄与人数 k があれば
 *         書き手 k 人（書き手の特定を防ぐため。issue #146）、無ければ意見 DEFAULT_MIN_OPINIONS 件
 *         （インポートした意見も数える）。論点の sourceProblemIds にクラスタの課題を記録する。
 * 注意: 生成後、各論点に対して linkQuestionToAllItems を非同期でトリガーする（どちらの方式でも同じ）。
 *       新しい論点は下書き（status: draft）として保存し、管理者が公開するまで参加者に見せない（issue #272）。
 *       クラスタリングの方式で論点を作れなかったとき（python-service の失敗、課題が少ない、
 *       下限を満たすまとまりが無い、LLM の応答が候補と合わない）は例外を投げ、管理画面に失敗を伝える。
 *       既存の方式には自動で切り替えない。
 *       既存の方式も、論点を作れなかったとき（課題が無い、LLM の失敗・空の応答）は例外を投げる。
 *       どちらの方式でも、論点を1件も保存できなかったとき・保存が1件でも失敗したときは例外を投げる。作り直し（issue #293）で、
 *       生成に失敗したのに古い下書きを消さないようにするため。
 *       戻り値は保存した論点（同じ文ですでにあった論点を含む）の ID の一覧で、作り直しで残す論点を決めるのに使う。
 */

import { isValidMinContributors } from "../constants/minContributors.js";
import { DEFAULT_EMBEDDING_MODEL } from "../constants/pipelineStages.js";
import Problem from "../models/Problem.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Theme from "../models/Theme.js";
import { clusterProblems } from "../services/embedding/embeddingService.js";
import { callLLM } from "../services/llmService.js";
import { resolveAuthorIds } from "../services/minContributorsService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";
import {
  CLUSTERING_SEED,
  CLUSTER_QUESTIONS_SCHEMA,
  type CandidateThreshold,
  DEFAULT_MIN_OPINIONS,
  firstSentence,
  parseClusterQuestions,
  selectClusterCandidates,
} from "../services/questionClustering.js";
import { linkQuestionToAllItems } from "./linkingWorker.js";

/** クラスタリングの方式を使うかどうかを決める環境変数 */
const CLUSTERED_QUESTION_GENERATION_ENV = "CLUSTERED_QUESTION_GENERATION";

/** LLM が返す重要論点オブジェクトの型 */
interface GeneratedQuestionObject {
  question: string;
  tagLine?: string;
  tags?: string[];
}

/** 保存する重要論点の内容 */
interface DraftQuestion {
  questionText: string;
  tagLine: string;
  tags: string[];
  /** 論点の根拠になった課題の ID（クラスタリングの方式だけが持つ） */
  sourceProblemIds?: string[];
}

/**
 * クラスタリングの方式を使うかを、呼び出しのたびに環境変数から判定する
 *
 * 注意: 既存のフラグ（ALLOW_DELETE_THEME など）と同じく、文字列 "true" のときだけ有効にする。
 */
const isClusteredQuestionGenerationEnabled = (): boolean =>
  process.env[CLUSTERED_QUESTION_GENERATION_ENV] === "true";

/**
 * テーマの最小寄与人数から、クラスタを論点の候補にする下限を決める
 *
 * @param minContributors - テーマの最小寄与人数 k（未設定なら null か undefined）
 * @throws k が不正な値の場合。書き手の特定を防ぐ設定を、黙って意見の件数に切り替えないため
 */
const resolveCandidateThreshold = (
  minContributors: number | null | undefined
): CandidateThreshold => {
  if (minContributors === null || minContributors === undefined) {
    return { kind: "opinions", min: DEFAULT_MIN_OPINIONS };
  }
  if (!isValidMinContributors(minContributors)) {
    throw new Error(
      `テーマの最小寄与人数が不正な値のため、重要論点を作れません: ${minContributors}`
    );
  }
  return { kind: "writers", min: minContributors };
};

/**
 * 候補のなさを管理者に伝える文を作る
 */
const describeNoCandidates = (threshold: CandidateThreshold): string =>
  threshold.kind === "writers"
    ? `書き手が${threshold.min}人以上の課題のまとまりが無いため、重要論点を作れません。書き手はチャットで意見を出した参加者だけを数えます（インポートした意見は数えません）`
    : `意見が${threshold.min}件以上の課題のまとまりが無いため、重要論点を作れません。参加者の意見が集まってから生成してください`;

/**
 * 重要論点を下書きとして保存し、リンキングを非同期で始める
 *
 * @returns 保存した（または同じ文ですでにあった）論点の ID
 * @throws 保存に失敗した場合。1件でも保存に失敗した生成は失敗として扱い、作り直しで古い下書きを消させない（issue #293）
 * 注意: 同じ文の論点がテーマにすでにある場合は、その論点の状態（公開中など）を変えない。
 */
async function saveDraftQuestion(
  themeId: string,
  draft: DraftQuestion
): Promise<string> {
  // questionText と themeId で一意にし、新規作成のときだけ値を入れる（$setOnInsert）
  const result = await SharpQuestion.findOneAndUpdate(
    { questionText: draft.questionText, themeId },
    {
      $setOnInsert: {
        questionText: draft.questionText,
        tagLine: draft.tagLine,
        tags: draft.tags,
        themeId,
        // 新しい論点は下書きにし、管理者が公開するまで参加者に見せない（issue #272）
        status: "draft",
        createdAt: new Date(),
      },
      // 根拠の課題は $addToSet で足す。同じ文の論点がすでにあっても、今回の根拠を失わない
      ...(draft.sourceProblemIds
        ? {
            $addToSet: {
              sourceProblemIds: { $each: draft.sourceProblemIds },
            },
          }
        : {}),
    },
    {
      upsert: true,
      new: true,
      setDefaultsOnInsert: true,
      runValidators: true,
    }
  );

  if (!result?._id) {
    throw new Error(`重要論点を保存できませんでした: ${draft.questionText}`);
  }
  const savedId = String(result._id);
  console.log(
    `[QuestionGenerator] Triggering linking for question ID: ${savedId}`
  );
  setTimeout(() => linkQuestionToAllItems(savedId), 0);
  return savedId;
}

/**
 * 既存の方式: 課題の全件を1回の LLM 呼び出しに渡して論点を作る
 */
async function generateQuestionsFromAllProblems(
  themeId: string
): Promise<string[]> {
  // 1. Fetch all problem statements for this theme
  const problems = await Problem.find({ themeId }, "statement").lean();
  if (!problems || problems.length === 0) {
    throw new Error(
      "課題がまだ無いため、重要論点を作れません。参加者の意見が集まってから生成してください"
    );
  }
  const problemStatements = problems.map((p) => p.statement);
  console.log(
    `[QuestionGenerator] Found ${problemStatements.length} problem statements for theme ${themeId}.`
  );

  // 2. パイプライン設定からシステムプロンプトとモデルを解決
  const { model: questionModel, prompt: questionPrompt } =
    await resolveStageConfig(themeId, "question_generation");

  const messages = [
    {
      role: "system" as const,
      content: questionPrompt,
    },
    {
      role: "user" as const,
      content: `Based on the following problem statements, please generate relevant questions in Japanese using the format "How Might We...":\n\n${problemStatements.join("\n- ")}\n\nFor each question, briefly describe both the current state ("現状はこう") and the desired state ("それをこうしたい") within 50-100 Japanese characters, in plain words that participants can read at a glance. Focus exclusively on describing these states without suggesting any specific means, methods, or solutions that could narrow the range of possible answers.\n\nPlease provide the output as a JSON object containing a "questions" array, where each element is an object with "question", "tagLine", and "tags" keys.`,
    },
  ];

  // 3. Call LLM
  console.log("[QuestionGenerator] Calling LLM to generate questions...");
  const llmResponse = (await callLLM(messages, true, questionModel)) as {
    questions?: GeneratedQuestionObject[];
  };

  if (
    !llmResponse ||
    !Array.isArray(llmResponse.questions) ||
    llmResponse.questions.length === 0
  ) {
    console.error(
      "[QuestionGenerator] Failed to get valid questions array from LLM response:",
      llmResponse
    );
    throw new Error("LLM の応答から重要論点を読み取れませんでした");
  }

  const generatedQuestionObjects = llmResponse.questions;
  console.log(
    `[QuestionGenerator] LLM generated ${generatedQuestionObjects.length} question objects.`
  );

  // 4. Save questions to DB (avoid duplicates)
  const savedIds: string[] = [];
  for (const questionObj of generatedQuestionObjects) {
    const questionText = questionObj.question;
    if (!questionText || typeof questionText !== "string") {
      console.warn(
        "[QuestionGenerator] Skipping invalid question object (missing or invalid text):",
        questionObj
      );
      continue;
    }
    savedIds.push(
      await saveDraftQuestion(themeId, {
        questionText: questionText.trim(),
        tagLine: questionObj.tagLine || "",
        tags: questionObj.tags || [],
      })
    );
  }

  console.log(
    `[QuestionGenerator] Successfully processed ${savedIds.length} questions (new or existing).`
  );
  return savedIds;
}

/**
 * クラスタリングの方式: 課題をクラスタに分け、下限を満たすクラスタごとに論点を1つ作る（issue #277）
 *
 * 注意: LLM の応答が候補と合わない場合は、1件も保存しない（根拠の記録が欠けた論点を作らないため）。
 *       課題が少なすぎる場合は python-service が 400 を返す（件数の下限は python-service だけが持つ）。
 * @throws 論点を1つも作れない場合（理由はメッセージに書く）
 */
async function generateQuestionsFromClusters(
  themeId: string
): Promise<string[]> {
  const theme = await Theme.findById(themeId)
    .select("minContributors embeddingModel")
    .lean();
  if (!theme) {
    throw new Error(`テーマ ${themeId} が見つかりません`);
  }
  const threshold = resolveCandidateThreshold(theme.minContributors);

  const problems = await Problem.find(
    { themeId },
    "statement sourceType sourceOriginId"
  ).lean();

  // 1. 課題の最初の1文をクラスタに分ける（埋め込みモデルはテーマの設定、無ければ既定）
  const embeddingModel = theme.embeddingModel ?? DEFAULT_EMBEDDING_MODEL;
  const clustering = await clusterProblems(
    problems.map((problem) => ({
      id: String(problem._id),
      text: firstSentence(problem.statement),
    })),
    embeddingModel,
    CLUSTERING_SEED
  );
  console.log(
    `[QuestionGenerator] Clustered ${problems.length} problems into ${clustering.nClusters} clusters (model: ${embeddingModel}, seed: ${clustering.seed}).`
  );

  // 2. 下限を満たすクラスタを候補にする
  const authorIdByProblemId = await resolveAuthorIds(problems);
  const candidates = selectClusterCandidates(
    clustering.clusters,
    authorIdByProblemId,
    threshold
  );
  if (candidates.length === 0) {
    throw new Error(describeNoCandidates(threshold));
  }

  // 3. 候補ごとの代表の意見を1回の LLM 呼び出しで渡し、候補ごとに論点を1つ作らせる
  const statementById = new Map(
    problems.map((problem) => [String(problem._id), problem.statement])
  );
  const clusterSections = candidates.map((candidate) =>
    [
      // 書き手が分からない課題だけのグループに「書き手 0 人」と書くと誤った情報になるため、書き手の人数は分かるときだけ書く
      `## グループ ${candidate.label}（${candidate.writerCount > 0 ? `書き手 ${candidate.writerCount} 人・` : ""}課題 ${candidate.problemIds.length} 件）`,
      ...candidate.representativeIds.map(
        (id) => `- ${statementById.get(id) ?? ""}`
      ),
    ].join("\n")
  );
  const { model, prompt } = await resolveStageConfig(
    themeId,
    "question_generation_cluster"
  );
  const llmResponse = await callLLM(
    [
      { role: "system", content: prompt },
      {
        role: "user",
        content: `次の課題のグループごとに、重要論点を1つずつ作ってください。各グループには、代表的な課題を挙げています。\n\n${clusterSections.join("\n\n")}`,
      },
    ],
    true,
    model,
    { jsonSchema: CLUSTER_QUESTIONS_SCHEMA }
  );
  const questions = parseClusterQuestions(
    llmResponse,
    candidates.map((candidate) => candidate.label)
  );

  // 4. 候補ごとの論点を、根拠の課題とともに下書きで保存する
  const savedIds: string[] = [];
  for (const candidate of candidates) {
    const question = questions.get(candidate.label);
    if (!question) {
      continue;
    }
    savedIds.push(
      await saveDraftQuestion(themeId, {
        questionText: question.question,
        tagLine: question.tagLine,
        tags: question.tags,
        sourceProblemIds: candidate.problemIds,
      })
    );
  }
  console.log(
    `[QuestionGenerator] Successfully processed ${savedIds.length} clustered questions (new or existing).`
  );
  return savedIds;
}

/**
 * テーマの重要論点を生成し、下書きとして保存する
 *
 * @param themeId 論点を作るテーマの ID
 * @returns 保存した論点（同じ文ですでにあった論点を含む）の ID の一覧（1件以上）
 * @throws 論点を1件も保存できなかった場合（理由はメッセージに書く）
 */
async function generateSharpQuestions(themeId: string): Promise<string[]> {
  const clustered = isClusteredQuestionGenerationEnabled();
  console.log(
    `[QuestionGenerator] Starting sharp question generation for theme ${themeId} (method: ${clustered ? "clustering" : "all problems"})...`
  );
  const savedIds = clustered
    ? await generateQuestionsFromClusters(themeId)
    : await generateQuestionsFromAllProblems(themeId);
  if (savedIds.length === 0) {
    throw new Error("重要論点を1件も保存できませんでした");
  }
  return savedIds;
}

export { generateSharpQuestions };
