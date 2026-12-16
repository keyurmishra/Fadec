import { useParams, useSearchParams } from 'react-router'

import { RegisterEditor } from '../components/RegisterEditor'
import { authApi } from '../lib/auth-api'
import { useDocumentTitle } from '../lib/useDocumentTitle'

/* /admin/sessions/:sessionId: the office views any register and corrects it with a reason. */
export function AdminSessionRegister() {
  const { sessionId = '' } = useParams()
  const [params] = useSearchParams()
  const course = params.get('course')
  useDocumentTitle('Register · Academy admin')
  return (
    <RegisterEditor
      api={authApi}
      base={`/api/admin/sessions/${encodeURIComponent(sessionId)}`}
      backTo={course ? `/admin/courses/${encodeURIComponent(course)}` : '/admin/courses'}
      backLabel={course ? 'Back to the course' : 'Courses'}
      office
    />
  )
}
