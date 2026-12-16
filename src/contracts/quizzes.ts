/*
  Quizzes as the studio and the portal actually speak them.

  assessment.ts holds the long-range quiz contract (numerical and image
  questions, negative marking, manual release). This file is the slice that is
  built: four question types, a server-owned deadline, autosave per answer, and
  a release rule that decides when a student may see a score.

  The same split as assessment.ts applies: `QuizQuestionAuthoringDTO` carries
  the answer key and only ever goes to the teacher; `StudentQuizQuestionDTO`
  is what an attempt delivers and never has a key, so sending the wrong one is
  a type error rather than a leak.
*/
import type { Id, IsoDateTime } from './common'

export type QuizQuestionType = 'SINGLE_CHOICE' | 'MULTIPLE_CHOICE' | 'TRUE_FALSE' | 'SHORT_ANSWER' | 'NUMERICAL'

/**
 * IMMEDIATE: on submit. AFTER_CLOSE: once the quiz window has ended.
 * MANUAL: once the teacher presses "Release results" (M10).
 */
export type QuizReleasePolicy = 'IMMEDIATE' | 'AFTER_CLOSE' | 'MANUAL'

/**
 * The key of a numerical question: full points when the answer is within
 * `tolerance` of `value` (inclusive), none otherwise. `unit` is shown to the
 * student beside the box and may be empty.
 */
export type QuizNumericKeyDTO = { value: number; tolerance: number; unit: string }

/** Derived like an assignment's: publication plus the window, with a manual close winning. */
export type QuizStatusView = 'DRAFT' | 'SCHEDULED' | 'OPEN' | 'CLOSED'

export type QuizOptionDTO = { id: Id; text: string }

/** Teacher view of a question: the only shape with the answer key. */
export type QuizQuestionAuthoringDTO = {
  id: Id
  position: number
  type: QuizQuestionType
  prompt: string
  points: number
  /** Empty for SHORT_ANSWER. TRUE_FALSE always has the two fixed options. */
  options: QuizOptionDTO[]
  /** One id for SINGLE_CHOICE and TRUE_FALSE, one or more for MULTIPLE_CHOICE, none for SHORT_ANSWER. */
  correctOptionIds: Id[]
  /** Guidance for whoever marks a short answer. Never sent to a student. */
  modelAnswer: string
  /** Only on NUMERICAL questions. Absent from snapshots taken before M10. */
  numeric?: QuizNumericKeyDTO | null
}

/** What the teacher sends to add or replace a question. */
export type QuizQuestionInput = {
  type: QuizQuestionType
  prompt: string
  points: number
  options: Array<{ id?: Id; text: string }>
  /** Indexes into `options`, so a new option can be marked correct before it has an id. */
  correctIndexes: number[]
  modelAnswer: string
  /** NUMERICAL only. */
  numericValue?: number
  tolerance?: number
  unit?: string
}

export type QuizValidationDTO = {
  canPublish: boolean
  requirements: Array<{ key: string; label: string; satisfied: boolean; detail?: string }>
}

/** Where a quiz sits beyond its course (M10). Both optional. */
export type QuizPlacementDTO = {
  subjectId: Id | null
  subjectName: string | null
  /** A lecture in the same course: the portal shows the quiz under it. */
  lectureId: Id | null
  lectureTitle: string | null
}

export type TeacherQuizSummaryDTO = QuizPlacementDTO & {
  id: Id
  courseId: Id
  courseTitle: string
  title: string
  status: QuizStatusView
  opensAt: IsoDateTime
  closesAt: IsoDateTime
  durationMinutes: number
  attemptsAllowed: number
  passPercent: number
  releasePolicy: QuizReleasePolicy
  questionCount: number
  maxScore: number
  /** Handed-in attempts, including ones the server submitted at the deadline. */
  attemptCount: number
  /** Distinct students who have handed in at least once. */
  studentCount: number
  enrolledCount: number
  /** Attempts with a short answer still unmarked. */
  toMarkCount: number
  /** Mean percentage over fully-marked attempts, or null when there are none. */
  averagePercent: number | null
  /** MANUAL only: when the teacher released results, or null while held back. */
  releasedAt: IsoDateTime | null
  updatedAt: IsoDateTime
}

/** Where one attempt stands for the teacher. */
export type QuizAttemptMarkingStatus = 'IN_PROGRESS' | 'TO_MARK' | 'MARKED'

export type TeacherQuizAttemptSummaryDTO = {
  id: Id
  quizId: Id
  studentId: Id
  studentName: string
  attemptNumber: number
  status: QuizAttemptMarkingStatus
  startedAt: IsoDateTime
  submittedAt: IsoDateTime | null
  /** True when the server closed it at the deadline rather than the student. */
  autoSubmitted: boolean
  /** Points so far: objective questions plus any short answers already marked. */
  score: number | null
  maxScore: number
  passed: boolean | null
  /** Set when an override or a corrected key changed this attempt's marks. */
  regradedAt: IsoDateTime | null
}

export type TeacherQuizDetailDTO = TeacherQuizSummaryDTO & {
  instructions: string
  shuffleQuestions: boolean
  createdAt: IsoDateTime
  publishedAt: IsoDateTime | null
  /** Questions can change only while the quiz is a draft. */
  editable: boolean
  questions: QuizQuestionAuthoringDTO[]
  publish: QuizValidationDTO
  attempts: TeacherQuizAttemptSummaryDTO[]
  statistics: QuizStatisticsDTO
  /** Corrections made to the key after publishing, newest first. */
  keyChanges: QuizKeyChangeDTO[]
}

/** Below this many marked attempts the statistics are withheld: too few to mean anything, and too easy to trace to one student. */
export const QUIZ_STATISTICS_MINIMUM = 3

export type QuizQuestionStatisticDTO = {
  questionId: Id
  position: number
  type: QuizQuestionType
  prompt: string
  points: number
  /** Marked answers counted, blanks included. */
  answered: number
  /** Share of those answers that earned full points, 0–100. */
  correctPercent: number
  averagePoints: number
}

export type QuizStatisticsDTO = {
  /** Handed-in attempts with every answer marked. */
  markedAttempts: number
  /** True when markedAttempts is below QUIZ_STATISTICS_MINIMUM: nothing below is filled in. */
  tooFew: boolean
  questions: QuizQuestionStatisticDTO[]
  /** Ten bands of score percentage: 0–9, 10–19, …, 90–100. */
  bands: number[]
}

export type QuizKeyChangeDTO = {
  id: Id
  questionId: Id
  questionPrompt: string
  reason: string
  /** Handed-in attempts whose score changed. */
  changedAttempts: number
  teacherName: string
  at: IsoDateTime
}

/** POST /api/teacher/quiz-questions/:id/key: correct the key of a published question and rescore. */
export type QuizKeyFixInput = {
  correctIndexes?: number[]
  numericValue?: number
  tolerance?: number
  reason: string
}

export type QuizKeyFixResultDTO = { quiz: TeacherQuizDetailDTO; changedAttempts: number }

/** One teacher change to an answer's points after it was scored from the key. */
export type QuizOverrideDTO = {
  questionId: Id
  previousPoints: number | null
  newPoints: number
  reason: string
  teacherName: string
  at: IsoDateTime
}

/** One answer in an attempt, as the teacher reviews it. */
export type TeacherQuizAnswerDTO = {
  question: QuizQuestionAuthoringDTO
  /** Option ids for choice questions; null when the student left it blank. */
  selectedOptionIds: Id[] | null
  text: string | null
  /** The number given on a numerical question. */
  number: number | null
  /** Null on a short answer that has not been marked yet. */
  awardedPoints: number | null
  isCorrect: boolean | null
  comment: string
  /** The reason, when a teacher overrode the score the key gave. */
  overrideReason: string | null
}

export type TeacherQuizAttemptDetailDTO = TeacherQuizAttemptSummaryDTO & {
  quizTitle: string
  courseTitle: string
  passPercent: number
  /** In the order the student saw them. */
  answers: TeacherQuizAnswerDTO[]
  /** Every override on this attempt, newest first. */
  overrides: QuizOverrideDTO[]
}

/* -------------------------------- student -------------------------------- */

export type StudentQuizStatus = 'SCHEDULED' | 'OPEN' | 'CLOSED'

export type StudentQuizSummaryDTO = QuizPlacementDTO & {
  id: Id
  courseId: Id
  courseTitle: string
  title: string
  status: StudentQuizStatus
  opensAt: IsoDateTime
  closesAt: IsoDateTime
  durationMinutes: number
  attemptsAllowed: number
  passPercent: number
  releasePolicy: QuizReleasePolicy
  questionCount: number
  maxScore: number
  /** Attempts handed in so far. */
  attemptsUsed: number
  /** True while an attempt is open and its deadline has not passed. */
  hasOpenAttempt: boolean
}

/** A question as delivered: no key, no model answer. */
export type StudentQuizQuestionDTO = {
  id: Id
  type: QuizQuestionType
  prompt: string
  points: number
  options: QuizOptionDTO[]
  /** NUMERICAL only: the unit shown beside the answer box, or null. */
  unit: string | null
}

export type StudentQuizAnswerValue = { optionIds: Id[] } | { text: string } | { number: number }

/** Per question, only once the result is released. */
export type StudentQuizQuestionResultDTO = {
  questionId: Id
  awardedPoints: number
  isCorrect: boolean | null
  correctOptionIds: Id[]
  /** NUMERICAL only, once released: the accepted value and tolerance. */
  correctNumber: { value: number; tolerance: number } | null
  comment: string
}

export type StudentQuizResultDTO = {
  score: number
  maxScore: number
  percent: number
  passed: boolean
  questions: StudentQuizQuestionResultDTO[]
}

export type StudentQuizAttemptStatus = 'IN_PROGRESS' | 'SUBMITTED'

export type StudentQuizAttemptDTO = {
  id: Id
  quizId: Id
  attemptNumber: number
  status: StudentQuizAttemptStatus
  startedAt: IsoDateTime
  /** The server's deadline. The countdown on screen reads this and nothing else. */
  expiresAt: IsoDateTime
  submittedAt: IsoDateTime | null
  autoSubmitted: boolean
  /** In the order this attempt delivered them. */
  questions: StudentQuizQuestionDTO[]
  answers: Record<Id, StudentQuizAnswerValue>
  /** Why there is no result yet, when there is none. */
  resultPending: 'MARKING' | 'AFTER_CLOSE' | 'MANUAL' | null
  result: StudentQuizResultDTO | null
  /** Set when the teacher changed a mark on this attempt after it was scored. Shown only with a released result. */
  regradedAt: IsoDateTime | null
}

export type StudentQuizDetailDTO = StudentQuizSummaryDTO & {
  instructions: string
  /** Newest first. */
  attempts: StudentQuizAttemptDTO[]
}

export type StudentQuizSaveAnswerResultDTO = { questionId: Id; savedAt: IsoDateTime }

/* ------------------------------ question bank ----------------------------- */

/** A reusable question kept under a subject (M10). Teacher only: it carries the key. */
export type BankQuestionDTO = {
  id: Id
  subjectId: Id
  subjectName: string
  /** Free tag such as "Fronts" or "Wind triangle". Empty when not set. */
  topic: string
  type: QuizQuestionType
  prompt: string
  points: number
  options: QuizOptionDTO[]
  correctOptionIds: Id[]
  modelAnswer: string
  numeric: QuizNumericKeyDTO | null
  authorName: string
  /** Only the author changes or deletes a bank question. Every teacher of the subject can copy it. */
  editable: boolean
  updatedAt: IsoDateTime
}

export type BankSubjectDTO = { id: Id; name: string; questionCount: number }

/** GET /api/teacher/question-bank */
export type QuestionBankDTO = {
  /** Subjects linked to one of this teacher's courses. */
  subjects: BankSubjectDTO[]
  items: BankQuestionDTO[]
}

/** POST /api/teacher/question-bank: a question input plus where it is filed. */
export type BankQuestionInput = QuizQuestionInput & { subjectId: Id; topic: string }

/* ------------------------------- results ---------------------------------- */

/**
 * One cell of a results table. A quiz cell counts the best released attempt,
 * an assignment cell the latest published mark. Anything else says why there
 * is no figure: nothing is ever shown as zero when it was not taken.
 */
export type ResultCellState =
  | 'RESULT'
  | 'NOT_TAKEN'
  | 'IN_PROGRESS'
  /** Handed in; a teacher still has to mark part of it. */
  | 'MARKING'
  /** Marked, but the quiz's release rule still holds it back. */
  | 'NOT_RELEASED'

export type ResultCellDTO = {
  state: ResultCellState
  score: number | null
  maxScore: number | null
  percent: number | null
  passed: boolean | null
  /** Handed-in attempts or submissions. */
  attempts: number
}

export type ResultColumnDTO = {
  id: Id
  kind: 'QUIZ' | 'ASSIGNMENT'
  title: string
  subjectName: string | null
  /** Quizzes only. */
  passPercent: number | null
  /** Mean of the RESULT cells, or null when there are none. */
  averagePercent: number | null
  resultCount: number
}

export type ResultRowDTO = {
  studentId: Id
  studentName: string
  studentNumber: string | null
  /** Keyed by column id. */
  cells: Record<Id, ResultCellDTO>
  /** Mean percentage over this student's quiz results, or null. Not weighted, not a course grade. */
  quizAverage: number | null
  assignmentAverage: number | null
}

/** GET /api/teacher/courses/:courseId/results, and the admin's copy. */
export type CourseResultsDTO = {
  courseId: Id
  courseTitle: string
  columns: ResultColumnDTO[]
  rows: ResultRowDTO[]
}

export type StudentResultItemDTO = {
  id: Id
  kind: 'QUIZ' | 'ASSIGNMENT'
  title: string
  subjectName: string | null
  cell: ResultCellDTO
  /** Where the student reads it in the portal. */
  href: string
}

/** GET /api/student/results: every course the student is enrolled on. */
export type StudentResultsDTO = {
  courses: Array<{ courseId: Id; courseTitle: string; quizAverage: number | null; assignmentAverage: number | null; items: StudentResultItemDTO[] }>
}

/** The quizzes shown under a lecture in the portal. */
export type StudentLectureQuizDTO = {
  id: Id
  title: string
  status: StudentQuizStatus
  attemptsUsed: number
  attemptsAllowed: number
  /** Best released result, or null. */
  bestPercent: number | null
}
