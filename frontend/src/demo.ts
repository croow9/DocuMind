import type { Detail, Document, Scope, Source } from './api'

const created_at = '2026-11-18T12:00:00Z'

export const demoDocuments: Document[] = [
  { id: 'release', title: 'Руководство по релизам', original_filename: 'release-guide.md', chunk_count: 12 },
  { id: 'api', title: 'Справочник API', original_filename: 'api-reference.pdf', chunk_count: 24 },
  { id: 'support', title: 'Поддержка и инциденты', original_filename: 'support-playbook.txt', chunk_count: 8 },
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
    description: 'Соберите шаги из руководства', refs: ['checks', 'deploy'] as ExtractName[],
    answer: 'Перед релизом пройдите три проверки.\n\n1. **Дождитесь зелёного CI.** Прогоните миграции на тестовой базе и проверьте ответы API на стенде. [1]\n2. **Подготовьте откат.** Зафиксируйте рабочую версию до начала выкладки. [1]\n3. **Проверьте приложение после выкладки.** Сделайте сквозной запрос и наблюдайте за частотой ошибок 15 минут. [2]',
  },
  {
    label: 'Разобраться с HTTP 429', question: 'Что делать, если API вернул HTTP 429?',
    description: 'Найдите правило в справочнике API', refs: ['limits'] as ExtractName[],
    answer: 'Прочитайте заголовок `Retry-After`. Он содержит **число секунд до следующей попытки**. Выждите это время и повторите запрос. [1]',
  },
  {
    label: 'Среагировать на инцидент', question: 'С чего начать разбор инцидента?',
    description: 'Найдите первые действия дежурного', refs: ['incidents'] as ExtractName[],
    answer: 'Зафиксируйте время начала и влияние на пользователей. Затем **назначьте координатора** и заведите общую хронологию действий. Если сбой связан со свежим релизом, согласуйте откат с координатором. [1]',
  },
]

export function demoAnswer(question: string, scope: Scope) {
  const allowed = (name: ExtractName) => scope.mode === 'documents' &&
    (!scope.ids.length || scope.ids.includes(extracts[name].document_id))
  const exact = examples.find((example) => example.question === question && example.refs.every(allowed))
  if (exact) return { content: exact.answer, citations: demoSources(exact.refs) }

  const terms = question.toLowerCase().match(/[\p{L}\p{N}-]{3,}/gu) ?? []
  const matches = (Object.keys(extracts) as ExtractName[]).filter((name) =>
    allowed(name) && terms.some((term) => extracts[name].content.toLowerCase().includes(term)),
  )
  const citations = demoSources(matches)
  return {
    content: citations.length
      ? citations.map((source) => `${source.content} [${source.number}]`).join('\n\n')
      : 'В демобиблиотеке нет подходящего фрагмента. Попробуйте спросить о релизах, лимитах API или инцидентах.',
    citations,
  }
}

export const demoHistory: Detail[] = examples.slice(0, 2).map((example, index) => ({
  id: `example-${index}`, title: example.label, created_at,
  messages: [
    { id: `example-q-${index}`, role: 'user', content: example.question, citations: [], created_at },
    { id: `example-a-${index}`, role: 'assistant', content: example.answer, citations: demoSources(example.refs), created_at },
  ],
}))
