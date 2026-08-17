import type { HostMenuRow } from './prompt.ts'
import type { AskAgent, AskUser } from './session.ts'

export type { AskAgent }

export interface UserQuestionsHost {
  userQuestions: {
    ask(request: {
      questions: Array<{
        id: string
        question: string
        header?: string
        detail?: string
        options?: Array<{ label: string; description?: string }>
      }>
      signal?: AbortSignal
      agent?: AskAgent
    }): Promise<{
      answers: Array<{ id: string; selected: string[]; custom?: string }>
    }>
  }
}

export function createAskUser(ctx: UserQuestionsHost): AskUser {
  return {
    async sms(detail, signal, agent) {
      const result = await ctx.userQuestions.ask({
        questions: [
          {
            id: 'sms',
            header: '短信验证码',
            question: '请输入堡垒机短信验证码',
            detail,
          },
        ],
        signal,
        agent,
      })
      const answer = result.answers.find((item) => item.id === 'sms') ?? result.answers[0]
      const custom = answer?.custom?.trim() ?? ''
      if (custom) return custom
      const selected = answer?.selected[0]?.trim() ?? ''
      if (selected) return selected
      throw new Error('用户未提供验证码')
    },
    async chooseHost(rows: HostMenuRow[], screen: string, signal, agent) {
      const result = await ctx.userQuestions.ask({
        questions: [
          {
            id: 'host',
            header: '选择主机',
            question: '请选择要登录的主机',
            detail: screen,
            options: rows.map((row) => ({
              label: row.index,
              description: `${row.name} ${row.ip ?? ''}`.trim(),
            })),
          },
        ],
        signal,
        agent,
      })
      const answer = result.answers.find((item) => item.id === 'host') ?? result.answers[0]
      const custom = answer?.custom?.trim() ?? ''
      if (custom) return custom
      const selected = answer?.selected[0]
      if (selected) return selected
      throw new Error('用户未选择主机')
    },
  }
}
