import type { Detail, Document, Scope, Source, SourceFragment } from './api'

const created_at = '2026-11-18T12:00:00Z'

export const demoDocuments: Document[] = [
  { id: 'release', title: 'Руководство по релизам', original_filename: 'release-guide.md', chunk_count: 2 },
  { id: 'api', title: 'Справочник API', original_filename: 'api-reference.md', chunk_count: 1 },
  { id: 'support', title: 'Поддержка и инциденты', original_filename: 'support-playbook.txt', chunk_count: 1 },
].map((doc) => ({ ...doc, created_at, source_type: 'upload', source_url: null, status: 'ready', error: null }))

const extracts = {
  checks: {
    document_id: 'release', heading_path: 'Релиз / Подготовка',
    content: 'Перед релизом дождитесь успешного прохождения CI. Запустите миграции на тестовой базе, проверьте ответы API на стенде и зафиксируйте версию, к которой можно откатиться.',
  },
  deploy: {
    document_id: 'release', heading_path: 'Релиз / Проверка после выкладки',
    content: 'Сразу после выкладки проверьте здоровье приложения и выполните один сквозной запрос. В течение 15 минут наблюдайте за частотой ошибок. Если ошибки растут, остановите выкладку и вернитесь к предыдущей версии.',
  },
  limits: {
    document_id: 'api', heading_path: 'HTTP API / Ограничения',
    content: 'Когда лимит запросов исчерпан, сервер возвращает HTTP 429 и заголовок Retry-After. Заголовок содержит число секунд до следующей попытки. Клиенту следует дождаться окончания паузы и повторить запрос.',
  },
  incidents: {
    document_id: 'support', heading_path: 'Инциденты / Первые действия',
    content: 'Запишите время начала инцидента и опишите влияние на пользователей. Назначьте координатора и откройте общую хронологию. Если причиной оказался свежий релиз, согласуйте откат с координатором.',
  },
}

type ExtractName = keyof typeof extracts

const surroundingText: Record<ExtractName, [string, string]> = {
  checks: ['Соберите изменения версии и уточните, кто принимает решение о выкладке.', 'Перед началом предупредите дежурного и укажите ожидаемое время завершения.'],
  deploy: ['Отметьте время запуска новой версии, чтобы найти его на графиках мониторинга.', 'Если проверка прошла успешно, отметьте результат в журнале релиза.'],
  limits: ['Ограничение частоты применяется к запросам клиента за установленное окно.', 'Если лимит срабатывает регулярно, уменьшите частоту или объедините однотипные запросы.'],
  incidents: ['Создайте запись об инциденте и разместите ссылку в канале дежурных.', 'Зафиксируйте время проверки после отката и сообщите о текущем статусе.'],
}

export function demoSourceContext(documentId: string): SourceFragment[] {
  return (Object.entries(extracts) as [ExtractName, (typeof extracts)[ExtractName]][])
    .filter(([, extract]) => extract.document_id === documentId)
    .flatMap(([id, extract]) => [
      { id: `${id}-before`, heading_path: extract.heading_path, content: surroundingText[id][0] },
      { id, heading_path: null, content: extract.content },
      { id: `${id}-after`, heading_path: null, content: surroundingText[id][1] },
    ])
}

export const filteredAnswer = 'В выбранных документах нет ответа на этот вопрос. Попробуйте поиск по всем документам.'

function demoSources(names: ExtractName[]): Source[] {
  return names.map((name, index) => {
    const item = extracts[name]
    return {
      ...item, number: index + 1, chunk_id: name, url: null,
      document_title: demoDocuments.find((doc) => doc.id === item.document_id)!.title,
    }
  })
}

export const examples = [
  {
    label: 'Подготовиться к релизу', question: 'Что нужно проверить перед релизом?',
    refs: ['checks', 'deploy'] as ExtractName[],
    answer: 'Перед релизом пройдите три проверки.\n\n1. **Дождитесь зелёного CI.** Прогоните миграции на тестовой базе и проверьте ответы API на стенде. [1]\n2. **Подготовьте откат.** Зафиксируйте рабочую версию до начала выкладки. [1]\n3. **Проверьте приложение после выкладки.** Сделайте сквозной запрос и наблюдайте за частотой ошибок 15 минут. [2]',
  },
  {
    label: 'Разобраться с HTTP 429', question: 'Что делать, если API вернул HTTP 429?',
    refs: ['limits'] as ExtractName[],
    answer: 'Прочитайте заголовок `Retry-After`. Он содержит **число секунд до следующей попытки**. Выждите это время и повторите запрос. [1]',
  },
  {
    label: 'Среагировать на инцидент', question: 'С чего начать разбор инцидента?',
    refs: ['incidents'] as ExtractName[],
    answer: 'Зафиксируйте время начала и влияние на пользователей. Затем **назначьте координатора** и заведите общую хронологию действий. Если сбой связан со свежим релизом, согласуйте откат с координатором. [1]',
  },
]

export function demoAnswer(question: string, scope: Scope) {
  const allowed = (name: ExtractName) => scope.mode === 'documents' &&
    (!scope.ids.length || scope.ids.includes(extracts[name].document_id))
  const query = question.trim().toLocaleLowerCase()
  const exact = examples.find((example) => example.question.toLocaleLowerCase() === query)
  const rollback = /откат\p{L}*|вернут\p{L}*\s+к\s+предыдущ\p{L}*\s+верс/iu.test(query)
  const result = exact ?? (
    /\b429\b|\bretry[- ]after\b|лимит\p{L}*\s+запрос/iu.test(query) ? examples[1]
      : rollback ? {
        refs: ['deploy', 'checks'] as ExtractName[],
        answer: 'Остановите выкладку и вернитесь к предыдущей рабочей версии. [1] Используйте версию, которую зафиксировали перед релизом. [2]',
      }
      : /перед\s+релиз|подготов\p{L}*\s+к\s+релиз/iu.test(query) ? examples[0]
      : /инцидент/iu.test(query) && /нача|перв|реаг/iu.test(query) ? examples[2] : undefined
  )
  if (result?.refs.every(allowed)) return { content: result.answer, citations: demoSources(result.refs) }
  return { content: result && scope.mode === 'documents' && scope.ids.length ? filteredAnswer
    : 'В демо доступны три сценария — релиз и откат, HTTP 429 и первые действия при инциденте. Войдите, чтобы искать по своим файлам.', citations: [] }
}

export const demoHistory: Detail[] = examples.slice(0, 2).map((example, index) => ({
  id: `example-${index}`, title: example.label, created_at,
  messages: [
    { id: `example-q-${index}`, role: 'user', content: example.question, citations: [], created_at },
    { id: `example-a-${index}`, role: 'assistant', content: example.answer, citations: demoSources(example.refs), created_at },
  ],
}))
