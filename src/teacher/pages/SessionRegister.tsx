import { useParams } from 'react-router'

import { RegisterEditor } from '../../components/RegisterEditor'
import { teacherApi } from '../../lib/teacher-api'
import { useDocumentTitle } from '../../lib/useDocumentTitle'

/* /teach/sessions/:sessionId: one session and its register. */
export function TeacherSessionRegister() {
  const { sessionId = '' } = useParams()
  useDocumentTitle('Register · Teaching studio')
  return <RegisterEditor api={teacherApi} base={`/api/teacher/sessions/${encodeURIComponent(sessionId)}`} backTo="/teach/live" backLabel="Live classes" />
}
