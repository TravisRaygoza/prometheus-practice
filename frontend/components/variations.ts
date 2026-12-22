import { workshop } from './workshop'
import { button, el, modal } from './ui'
import { request } from './practice'
import { dateLabel } from './lesson'

export const proofName = 'Prove You Know It'
export type Options = {
  families: Array<{ id: string; title: string; available: number; total: number }>
  ready: number
  waiting: number
  earliest: string
}

export function customPractice(open: (id: string) => void, back: () => void) {
  const body = el('div', 'studyBox')
  const dialog = modal('Custom practice', body)
  const status = el('p', 'studyInfo', 'Checking the exercise library…')
  status.role = 'status'
  const previous = button('Problems', back, 'small', 'left')
  const select = el('select')
  select.id = 'customFamily'
  const label = el('label', 'studyField', 'Choose a skill')
  label.append(select)
  const include = el('input')
  include.type = 'checkbox'
  include.id = 'customRepeats'
  const repeats = el('label', 'studyCosts')
  repeats.append(include, ' Include exercises I have seen')
  const study = button(
    'Create exercise',
    async () => {
      study.disabled = true
      try {
        const { problemId } = await request<{ problemId: string }>('/variations/draw', {
          family: select.value,
          preference: include.checked ? 'any' : 'fresh',
        })
        if (!body.isConnected || !dialog.open) return
        dialog.close()
        open(problemId)
      } catch (e) {
        status.textContent = e instanceof Error ? e.message : 'Reopen Custom to retry.'
        study.disabled = false
      }
    },
    'primary',
    'play',
  )
  study.id = 'customStart'
  study.disabled = true
  const proof = el('p', 'studyPolicy')
  const controls = el('div', 'row')
  const create = button(
    'Create with Prometheus',
    () => workshop(open, () => customPractice(open, back)),
    'outline',
    'star',
  )
  create.id = 'designExercise'
  controls.append(previous, create)
  body.append(
    controls,
    el(
      'p',
      'studyCopy',
      'Choose from the offline set or have Prometheus create a new challenge. Opening a problem counts as seeing it.',
    ),
    label,
    repeats,
    status,
    study,
    proof,
  )
  void request<Options>('/variations')
    .then((data) => {
      if (!body.isConnected || !dialog.open) return
      select.add(new Option('Choose for me', ''))
      for (const family of data.families) select.add(new Option(family.title, family.id))
      const update = () => {
        const choices = data.families.filter((f) => !select.value || select.value === f.id)
        const count = choices.reduce((n, f) => n + f.available, 0)
        const total = choices.reduce((n, f) => n + f.total, 0)
        status.textContent =
          count +
          ' of ' +
          total +
          ' unseen · ' +
          (count ? 'Two approaches per problem' : 'Include repeats or choose another skill.')
        study.disabled = !count && !include.checked
      }
      select.onchange = include.onchange = update
      proof.textContent =
        'Want to try it without help? Open Exams → Custom set.' +
        (data.ready
          ? ' You also have a delayed check ready under ' + proofName + '.'
          : data.earliest
            ? ' Next delayed check · ' + dateLabel(data.earliest)
            : '')
      update()
    })
    .catch((e) => {
      status.textContent = e.message
    })
}
