# Prometheus Practice

Practice Python interviews on your own computer. Solve **227 coding exercises**, compare approaches, save passing solutions and try again without help. The editor, Python tests, Ghost Code, exams and review history work with **AI off**. No account, API key or model required.

## Start practicing

Install [Node.js LTS](https://nodejs.org/) with npm and [Python 3](https://www.python.org/downloads/) (3.9 or newer). Use a current browser. Firefox was used for release testing.

[Download the source ZIP](https://github.com/TravisRaygoza/prometheus-practice/archive/refs/heads/main.zip), extract it and open a terminal in the folder containing `package.json`. Run these two commands.

```sh
npm ci
npm start
```

The first command downloads the locked dependencies, including the Python browser runtime. The second builds the app and opens a local browser session. Keep that terminal open. To stop, press **Ctrl+C**. Next time, only run `npm start`. Launch the app this way to get a fresh sign-in link if a tab expires.

**First exercise** — Open **Problems → Originals → P-01**, *Seed Vault Requests*. Before coding, decide what happens to the stock when a delivery would exceed capacity. The function returns the indices of rejected requests. What value do you need to keep between deliveries?

1. Try **Run** on the examples. **Submit** checks the full local suite.
2. Save a passing solution under a name you will recognize. The saved version can become your Ghost Code guide.
3. Open **Solutions** to compare approaches and explain their time and space costs. Guidance counts as assistance. Try an independent retry when ready.
4. Use **Today** to plan a session, **Exams** to practice without coaching and **Review** to revisit your attempts.

## Two ways to study

**Originals** contains 75 new exercises in three sets of 25. Foundations starts with conditions, state and traversal. Operations applies algorithms to practical constraints. Networks covers connections, grids and paths. Each exercise includes two reference implementations, complexity notes, progressive hints, tests and a follow-up. The 75 interview prompts are another way to practice these same tasks.

**Weeks** contains 152 scenario-based exercises from an earlier eight-week curriculum. Start with Week 1 or use **Problems → Week map** to look up a technique, prerequisite or related LeetCode number. Each week builds on earlier work. The last two weeks ask you to recognize techniques in mixed problems.

| Week | Exercises | Focus | Example | Related LeetCode number |
|---|---:|---|---|---:|
| 1 | 20 | Arrays, hashing, two pointers, sliding windows | W1-01 · Four SKUs that fill a pallet exactly | #18 |
| 2 | 20 | Stacks, linked lists, search, intervals | W2-03 · Evaluate a postfix alert formula | #150 |
| 3 | 20 | Trees, heaps, tries | W3-13 · Cheapest flight and hotel bundles | #373 |
| 4 | 20 | Graphs, flood fill, dependencies, shortest paths | W4-01 · Outage clusters in a rack map | #200 |
| 5 | 22 | Backtracking and dynamic programming | W5-04 · Kits that hit a weight target | #39 |
| 6 | 22 | Dynamic programming, greedy choices, intervals, bits | W6-17 · Inserting a maintenance window into the calendar | #57 |
| 7 | 18 | Mixed practice with lists, matrices and data structures | W7-09 · Flipping conveyor batches of k | #25 |
| 8 | 10 | Transfer to unfamiliar scenarios | W8-09 · Fewest sprinklers for overlapping lawn segments | #452 |

For example, W1-01 uses sorting and two pointers, a pattern related to #18. The warehouse exercise requires distinct weight combinations in lexicographic order. Read each exercise's signature, tie rules and return requirements before coding.

The weekly scenarios were developed with AI assistance. External numbers identify related techniques. This project is independent of LeetCode and includes no official question catalog or company interview bank. The weekly exercises have their own descriptions, examples and checks.

## Where your work lives

The app runs on the loopback interface at `http://localhost:18789/practice/`. A local Python server handles sessions and SQLite. CodeMirror provides the editor. Pyodide 0.29.3 runs learner Python in a browser worker. It's a personal practice app. Keep the server on your computer and avoid running untrusted code.

- Every fresh installation starts with an empty study profile. The app stores progress in `~/.prometheus-practice-community/study.sqlite3` outside this repository. Launches under the same operating-system account share this profile.
- Use **Backups** to export before moving computers. Your exports can contain drafts, chats, notes and saved solutions. Keep them private. Never commit a backup, a database or a screenshot with personal data.
- The app starts with AI disabled. If enabled, tutoring requests can include the active exercise, code, recent conversation, relevant learning context and results. Only enable a local runtime you trust. The tutor cannot award a pass.
- Passing tests cover the included fixtures. They do not establish optimality or correctness for every possible input.

## Optional local tutor

You can skip this section entirely. Stop the current Practice server before changing tutor settings. Start again with `PRACTICE_MODEL=off` to switch AI off. The examples below use a POSIX shell.

### Use your own local model

If you already run [Ollama](https://ollama.com/) locally, choose an installed chat model from `ollama list` that supports JSON output. Substitute its actual name in the following command.

```sh
PRACTICE_MODEL="your-installed-model:tag" npm start
```

Practice checks the local model list at `127.0.0.1:11434` and uses `/api/chat`. It does not pull weights or offer a cloud fallback. Use a local model and disable cloud access in your runtime if needed. This connector was tested with simulated responses. Output quality and support vary by model.

### Try the experimental Prometheus Tutor v1 adapter

**Known limitation** — In a live Firefox check, the adapter incorrectly applied a delivery above capacity and answered 7 instead of 3. It can also give misleading explanations. Check advice against Python results. The live test is included so this failure can be reproduced.

This small optional [adapter ZIP](https://github.com/TravisRaygoza/prometheus-practice/releases/download/v1.0.0/prometheus-tutor-v1.zip) targets one specific **Apple Silicon MLX** model. The archive contains low-rank weights, configuration, license and attribution. The full model is a separate multi-gigabyte download. The adapter cannot be applied to an arbitrary Ollama or GGUF model.

<details>
<summary>Install the MLX adapter on an Apple Silicon Mac</summary>

Use a Python 3.12 virtual environment with Git available. These are the runtime versions used for the release check. Start in the project directory.

```sh
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install 'mlx==0.32.5' 'transformers==5.25.1' 'mlx-lm @ git+https://github.com/ml-explore/mlx-lm.git@0d4d3d04f8ab7ce4a51e7209e8615755a48ba94d'
mkdir -p "$HOME/.prometheus-practice-community"
shasum -a 256 "$HOME/Downloads/prometheus-tutor-v1.zip"
```

Verify the downloaded ZIP's SHA-256 before extracting it. Stop if it differs from `89ae3fe07b84d0c2f8ca4d938b8d215805faf9864e30380663331699170e913a`.

```sh
unzip "$HOME/Downloads/prometheus-tutor-v1.zip" -d "$HOME/.prometheus-practice-community"
```

If you have [the pinned Qwen3.5-9B-4bit checkpoint](https://huggingface.co/mlx-community/Qwen3.5-9B-4bit/tree/8b2b98c00a6b4d291155e4890773ca8f769aee53), point `PRACTICE_BASE` at its local folder. Otherwise, the following optional command downloads it once.

```sh
hf download mlx-community/Qwen3.5-9B-4bit --revision 8b2b98c00a6b4d291155e4890773ca8f769aee53 --local-dir "$HOME/.prometheus-practice-community/Qwen3.5-9B-4bit"
```

To use it later, activate the virtual environment and run the following command.

```sh
PRACTICE_MODEL=prometheus-tutor-v1 npm start
```

The app checks both adapter file hashes. A local worker loads the supplied base and adapter on request and exits after the answer. This frees memory between questions and adds startup latency. Missing files, invalid output and timeouts can prevent a reply.

</details>

<details>
<summary>How the tutor was trained</summary>

The goal was a compact, local Python tutor that can give a small hint, trace a value or compare approaches. A 4-bit 9B base reduces weight storage on a personal computer. LoRA keeps the base frozen and makes the teaching changes portable. Personality, language and practice context are also supplied by application code.

- **Base** — MLX Community Qwen3.5-9B-4bit at the revision linked above.
- **Examples** — 166 authored or synthetic training examples covering concepts, tutoring exchanges and implementations. Eight separate exchanges were used for validation. No learner history or chat export is distributed.
- **Method** — Assistant-token loss with thinking disabled. Rank 8, scale 8, zero dropout on the last two layers, 991,232 trainable parameters. Seed 4921. One example per update, 166 updates, 8,125 assistant tokens. AdamW with learning rate 0.00003, weight decay 0.01 and gradient clipping at 1.0.
- **Observed result** — Average validation negative log likelihood fell from 3.1567 to 2.3307 on those eight exchanges. This measures token prediction on a small sample. It cannot establish tutoring accuracy.
- **Public examples** — Run `python3 -B scripts/teaching_examples.py > examples.jsonl` to create 150 example pairs from the 75 public Originals. The script reads only the three exercise packs. These are fresh examples illustrating the format. The historical corpus and later private checkpoints are excluded, so this is not a bit-for-bit training reproduction.

</details>

## Verification

After `npm ci`, run the following checks with Python 3 available as `python3`.

```sh
npm run build
npm test
node tests/references.mjs
```

The reference suite executes solutions against their fixtures in Pyodide, including separate offline variations. To run the optional browser check, install Firefox and run `npm install --no-save --package-lock=false puppeteer-core`. Set `FIREFOX` to the Firefox executable if the default macOS path does not apply. Run `node tests/community-firefox.mjs`. It uses a temporary profile and database. The separate `tests/tutor-firefox.mjs` requires an explicitly selected model and tests the known capacity-limit error.

## License

The application and included exercises are released under the [MIT License](LICENSE). Dependencies retain their respective licenses. The optional Tutor v1 adapter is distributed separately under Apache-2.0 with its own license and notice. The base model is obtained directly from its publisher.
