import { MotionConfig } from 'motion/react'
import { useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router'

import { Account } from './account/Account'
import { RequireSession } from './account/session'
import { SetPassword } from './account/SetPassword'
import { SignIn } from './account/SignIn'
import { AdminAccounts } from './admin/Accounts'
import { AdminApplicationDetail } from './admin/ApplicationDetail'
import { AdminCourseDetail } from './admin/CourseDetail'
import { AdminCourses } from './admin/Courses'
import { AdminApplications } from './admin/Applications'
import { AdminShell } from './admin/AdminShell'
import { AdminSignUps } from './admin/SignUps'
import { Footer } from './components/Footer'
import { Header } from './components/Header'
import { ToastProvider } from './components/Toast'
import { StoreProvider } from './lib/store'
import { Admissions } from './pages/Admissions'
import { Apply } from './pages/Apply'
import { Events } from './pages/Events'
import { Home } from './pages/Home'
import { NotFound } from './pages/NotFound'
import { ProgrammeDetail } from './pages/ProgrammeDetail'
import { Programmes } from './pages/Programmes'
import { Styleguide } from './pages/Styleguide'
import { SubjectDetail as StudentSubjectDetail, Subjects as StudentSubjects } from './pages/Subjects'
import { RequireStudent, StudentShell } from './learn/components/StudentShell'
import { StudentAssignmentDetail } from './learn/pages/AssignmentDetail'
import { StudentCourses } from './learn/pages/Courses'
import { StudentCourseOutline } from './learn/pages/CourseOutline'
import { StudentLecture } from './learn/pages/Lecture'
import { StudentAssignments } from './learn/pages/Assignments'
import { StudentQuizDetail } from './learn/pages/QuizDetail'
import { StudentQuizzes } from './learn/pages/Quizzes'
import { TeacherStudents } from './teacher/pages/Students'
import { RequireTeacher, TeacherShell } from './teacher/components/TeacherShell'
import { TeacherAssignmentDetail } from './teacher/pages/AssignmentDetail'
import { TeacherAssignments } from './teacher/pages/Assignments'
import { TeacherCourseDetail } from './teacher/pages/CourseDetail'
import { TeacherCourses } from './teacher/pages/Courses'
import { TeacherLectureDetail } from './teacher/pages/LectureDetail'
import { TeacherLectures } from './teacher/pages/Lectures'
import { TeacherOverview } from './teacher/pages/Overview'
import { TeacherPlaceholder } from './teacher/pages/Placeholder'
import { TeacherLiveClasses } from './teacher/pages/LiveClasses'
import { TeacherSessionRegister } from './teacher/pages/SessionRegister'
import { TeacherAttendance } from './teacher/pages/Attendance'
import { TeacherAnnouncements } from './teacher/pages/Announcements'
import { StudentAnnouncements } from './learn/pages/Announcements'
import { AdminAnnouncements } from './admin/Announcements'
import { AdminStorage } from './admin/Storage'
import { AdminEmail } from './admin/Email'
import { TeacherAnalytics } from './teacher/pages/Analytics'
import { StudentTimetable } from './learn/pages/Timetable'
import { StudentProgress } from './learn/pages/Progress'
import { AdminSessionRegister } from './admin/SessionRegister'
import { TeacherQuizAttempt } from './teacher/pages/QuizAttempt'
import { TeacherQuestionBank } from './teacher/pages/QuestionBank'
import { TeacherResults } from './teacher/pages/Results'
import { StudentResults } from './learn/pages/Results'
import { TeacherQuizDetail } from './teacher/pages/QuizDetail'
import { TeacherQuizzes } from './teacher/pages/Quizzes'
import { TeacherSubjectDetail } from './teacher/pages/SubjectDetail'
import { TeacherSubmissionDetail } from './teacher/pages/SubmissionDetail'
import { TeacherSubmissions } from './teacher/pages/Submissions'
import { TeacherSubjects } from './teacher/pages/Subjects'

/** Scroll to the top on a new page, or to the #hash target when there is one. */
function ScrollManager() {
  const { pathname, hash } = useLocation()
  useEffect(() => {
    if (hash) {
      const el = document.getElementById(hash.slice(1))
      if (el) {
        requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }))
        return
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [pathname, hash])
  return null
}

/*
  The teaching studio is its own workspace: it renders its own shell, sidebar
  and top bar, and none of the marketing chrome. Every public route below is
  unchanged.
*/
function AppRoutes() {
  const { pathname } = useLocation()
  // Both signed-in workspaces carry their own chrome, so the marketing footer
  // stays out of them.
  const isStudio =
    pathname === '/teach' ||
    pathname.startsWith('/teach/') ||
    pathname === '/learn' ||
    pathname.startsWith('/learn/') ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/')

  return (
    <>
      <main id="main" tabIndex={-1} className="focus:outline-none">
        <Routes>
          <Route index element={<Home />} />
          <Route path="programmes" element={<Programmes />} />
          <Route path="programmes/:slug" element={<ProgrammeDetail />} />
          <Route path="admissions" element={<Admissions />} />
          <Route path="apply" element={<Apply />} />
          {/* The old device-only student hub is retired: its address opens the real portal. */}
          <Route path="dashboard" element={<Navigate to="/learn" replace />} />

          <Route
            path="signin"
            element={
              <>
                <Header />
                <SignIn />
              </>
            }
          />
          <Route
            path="account/password"
            element={
              <>
                <Header />
                <SetPassword />
              </>
            }
          />
          <Route
            path="account"
            element={
              <RequireSession>
                <Header />
                <Account />
              </RequireSession>
            }
          />
          <Route
            path="admin"
            element={
              <RequireSession workspace="ACADEMY_ADMIN">
                <AdminShell />
              </RequireSession>
            }
          >
            <Route index element={<Navigate to="/admin/applications" replace />} />
            <Route path="applications" element={<AdminApplications />} />
            <Route path="applications/:id" element={<AdminApplicationDetail />} />
            <Route path="courses" element={<AdminCourses />} />
            <Route path="announcements" element={<AdminAnnouncements />} />
            <Route path="storage" element={<AdminStorage />} />
            <Route path="email" element={<AdminEmail />} />
            <Route path="courses/:id" element={<AdminCourseDetail />} />
            <Route path="sessions/:sessionId" element={<AdminSessionRegister />} />
            <Route path="accounts" element={<AdminAccounts />} />
            <Route path="sign-ups" element={<AdminSignUps />} />
          </Route>
          <Route path="subjects" element={<StudentSubjects />} />
          <Route path="subjects/:subjectId" element={<StudentSubjectDetail />} />
          <Route path="events" element={<Events />} />
          <Route path="styleguide" element={<Styleguide />} />

          <Route path="learn/signin" element={<SignIn workspace="STUDENT" />} />
          <Route
            path="learn"
            element={
              <RequireStudent>
                <StudentShell />
              </RequireStudent>
            }
          >
            <Route index element={<Navigate to="/learn/courses" replace />} />
            <Route path="courses" element={<StudentCourses />} />
            <Route path="courses/:courseId" element={<StudentCourseOutline />} />
            <Route path="timetable" element={<StudentTimetable />} />
            <Route path="progress" element={<StudentProgress />} />
            <Route path="results" element={<StudentResults />} />
            <Route path="announcements" element={<StudentAnnouncements />} />
            <Route path="lectures/:lectureId" element={<StudentLecture />} />
            <Route path="assignments" element={<StudentAssignments />} />
            <Route path="assignments/:assignmentId" element={<StudentAssignmentDetail />} />
            <Route path="quizzes" element={<StudentQuizzes />} />
            <Route path="quizzes/:quizId" element={<StudentQuizDetail />} />
          </Route>

          <Route path="teach/signin" element={<SignIn workspace="TEACHER" />} />
          <Route
            path="teach"
            element={
              <RequireTeacher>
                <TeacherShell />
              </RequireTeacher>
            }
          >
            <Route index element={<Navigate to="/teach/overview" replace />} />
            <Route path="overview" element={<TeacherOverview />} />
            <Route path="courses" element={<TeacherCourses />} />
            <Route path="courses/:courseId/curriculum" element={<TeacherCourseDetail />} />
            <Route path="subjects" element={<TeacherSubjects />} />
            <Route path="subjects/:subjectId" element={<TeacherSubjectDetail />} />
            <Route path="lectures" element={<TeacherLectures />} />
            <Route path="lectures/:lectureId" element={<TeacherLectureDetail />} />
            <Route path="assignments" element={<TeacherAssignments />} />
            <Route path="assignments/:assignmentId" element={<TeacherAssignmentDetail />} />
            <Route path="submissions" element={<TeacherSubmissions />} />
            <Route path="submissions/:submissionId" element={<TeacherSubmissionDetail />} />
            <Route path="quizzes" element={<TeacherQuizzes />} />
            <Route path="quizzes/:quizId" element={<TeacherQuizDetail />} />
            <Route path="quizzes/:quizId/attempts/:attemptId" element={<TeacherQuizAttempt />} />
            <Route path="question-bank" element={<TeacherQuestionBank />} />
            <Route path="results" element={<TeacherResults />} />
            <Route path="live" element={<TeacherLiveClasses />} />
            <Route path="sessions/:sessionId" element={<TeacherSessionRegister />} />
            <Route path="attendance" element={<TeacherAttendance />} />
            <Route path="students" element={<TeacherStudents />} />
            <Route path="announcements" element={<TeacherAnnouncements />} />
            <Route path="analytics" element={<TeacherAnalytics />} />
            <Route
              path="settings"
              element={
                <TeacherPlaceholder
                  title="Profile & Settings"
                  phase="Phase 7"
                  description="Your teaching profile, assigned courses and notification preferences."
                  items={['Profile photo and department', 'Assigned courses', 'Notification preferences']}
                />
              }
            />
          </Route>

          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      {!isStudio && <Footer />}
    </>
  )
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <StoreProvider>
          <ToastProvider>
            <ScrollManager />
            <a href="#main" className="sr-only z-[100] rounded-[10px] bg-fg px-4 py-2 text-bg focus:not-sr-only focus:fixed focus:top-3 focus:left-3">
              Skip to content
            </a>
            <AppRoutes />
          </ToastProvider>
        </StoreProvider>
      </BrowserRouter>
    </MotionConfig>
  )
}
