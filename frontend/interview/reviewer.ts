import {el} from '../components/ui'
import type {Problem} from '../components/practice'

export const steps = [
  {key:'clarification', name:'Clarify', criterion:'Event semantics', title:'What do we measure?',
    prompt:'Identify what would make two event feeds give different answers.', placeholder:'I need to know whether…',
    check:'Have you defined a stronger signal, the time unit and the end of the feed?', follow:'Ask me to clarify one condition.'},
  {key:'policy', name:'Policy', criterion:'State and ordering', title:'What remains unresolved?',
    prompt:'Describe the data you keep after each new signal. Explain when an earlier signal can be retired.',
    placeholder:'For each pending signal…', check:'Can a pending signal be removed too soon?', follow:'Challenge the invariant I chose.'},
  {key:'example', name:'Trace', criterion:'Worked example', title:'Trace the six signals',
    prompt:'For 8, 3, 8, 10, 4, 4 give the wait for each position. Explain a tie and a missing response.',
    placeholder:'At position zero…', check:'Did you get [3, 1, 1, 0, 0, 0]? An equal reading never resolves a wait.',
    follow:'Check my trace, one event at a time.'},
  {key:'tradeoffs', name:'Trade-offs', criterion:'Memory and cost', title:'What if the stream never ends?',
    prompt:'Compare rescanning the readings with storing pending events. Consider a feed that keeps falling.',
    placeholder:'The largest backlog occurs when…', check:'Explain amortized work, worst-case space and a safe policy for expiry.',
    follow:'Ask me to justify the cost of one long backlog.'},
] as const
export const clarifications = [
  {id:'tie', short:'Equal values', question:'Does a tie count?', answer:'Only a strictly higher reading counts.'},
  {id:'unknown', short:'No match', question:'What if no higher reading arrives?', answer:'Return zero at the end of the feed.'},
  {id:'rename', short:'Time', question:'What is one time unit?', answer:'One event, regardless of elapsed seconds.'},
  {id:'ownership', short:'Order', question:'Can signals arrive late?', answer:'The feed is in final chronological order.'},
] as const
export type AnswerKey = (typeof steps)[number]['key']
export type Clarification = (typeof clarifications)[number]
export type Rehearsal = Record<AnswerKey, string> & {step:number; review:AnswerKey[]; clarified:Clarification['id'][]}
export function readRehearsal(text:string):Rehearsal {
  const data = JSON.parse(text)
  return {...data, clarified:data.clarified ?? []}
}
export function brief(problem: Problem) {
  const card = el('section', 'iv-brief')
  card.append(el('small','','Practice interview'),el('h1','',problem.title),
    el('p','iv-description',problem.description), el('pre','','8   3   8   10   4   4'))
  return card
}
