"""Optional Apple Silicon tutor. The app never downloads models or opens an MLX port."""
from hashlib import sha256
import importlib.util
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import time

PROFILE = "prometheus-tutor-v1"
EXPECTED = {
    "adapters.safetensors": "9769327ae2a135642c2ae5d98415afeca4e97042c2b8f44b3e08ea65556bc542",
    "adapter_config.json": "490294524c9a871b8e520f02af066dedc00bbb5bbeb20635dca51fbfc6ca9dd9",
}


def directories():
    root = Path.home() / '.prometheus-practice-community'
    base = Path(os.environ.get("PRACTICE_BASE") or root / "Qwen3.5-9B-4bit").expanduser()
    adapter = Path(os.environ.get("PRACTICE_ADAPTER") or root / PROFILE).expanduser()
    return base.resolve(), adapter.resolve()


def ready():
    base, adapter = directories()
    return (importlib.util.find_spec("mlx_lm") is not None
            and all((base / n).is_file() for n in ['config.json', 'tokenizer.json', 'model.safetensors.index.json'])
            and all((adapter / n).is_file() for n in EXPECTED))


def ask(turns, cancel):
    # Only the fixed worker receives text over stdin. No model output is a command.
    env = dict(os.environ, HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
    with subprocess.Popen([sys.executable, "-I", "-B", str(Path(__file__).resolve())],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, env=env) as proc:
        payload = json.dumps(turns).encode()
        deadline = time.monotonic() + 120
        try:
            while not cancel.is_set() and time.monotonic() < deadline:
                try:
                    output, _ = proc.communicate(payload, timeout=0.25)
                except subprocess.TimeoutExpired:
                    payload = None
                    continue
                if proc.returncode or len(output) > 65536:
                    raise ValueError("Local tutor failed")
                return output.decode()
            raise TimeoutError()
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()


def format_task(turn):
    """Keep the active contract and learner example next to each other.

    The training format is a short plain question. Supporting material stays
    untrusted user data and never becomes a system instruction.
    """
    payload = json.loads(turn["content"])
    task = payload.get("practice", {})
    if "thisReply" not in payload:
        return
    if not task.get("description") or "ghost" in task or "interview" in task:
        return
    question = payload.pop("request")
    contract = task.pop("description")
    samples = task.pop("examples", [])
    # The model saw plain questions in training. Omit unrelated sample
    # numbers and empty starter code for a new, self-contained scenario.
    if re.search(r'(?i)\b(example|case|sample|test|ejemplo|caso|prueba)\b', question):
        task["examples"] = samples
    if (task.get("code") or "").strip() == (task.get("signature") or "").strip():
        task.pop("code", None)
    context = {k: v for k, v in task.items() if v and k not in ("title", "signature", "variant")}
    turn["content"] = (
        "Additional data: " + json.dumps(context, ensure_ascii=False) +
        "\nExercise rules: " + contract + "\n\n" + question
    )
    return True


def final_text(text):
    # This adapter uses the non-thinking template. Reject unexpected reasoning blocks.
    if not text.strip() or "<think>" in text or "</think>" in text:
        raise ValueError("Invalid visible answer")
    return text.strip()


def main():
    base, adapter = directories()
    for file, expected in EXPECTED.items():
        if sha256((adapter / file).read_bytes()).hexdigest() != expected:
            raise ValueError("Unexpected adapter")
    turns = json.load(sys.stdin)
    plain = format_task(turns[-1])
    # This adapter was trained on plain tutor turns. Keep the structured input,
    # but serialize the final answer ourselves after the actual stop token.
    for turn in turns:
        if turn["role"] == "assistant":
            demo = json.loads(turn["content"])
            turn["content"] = "\n\n".join(x for x in (demo["explanation"], demo["question"]) if x)
    if plain:
        # Preserve the personality, language and teaching rules but avoid
        # giving the small model two contradictory serialization instructions.
        system = turns[0]["content"]
        start = system.find("Reply as exactly one JSON object")
        end = system.find("Do not wrap JSON in a code fence.")
        if start >= 0 and end >= start:
            system = system[:start] + system[end+len("Do not wrap JSON in a code fence."):]
        system = system.replace('Set question to "".', '')
        turns[0]["content"] = system + (
            "\nWrite plain text or Markdown. For a concrete scenario, check the proposed "
            "state against every applicable rule before reporting the actual result. "
            "Give the reason and then the result in the same sentence."
        )
    else:
        turns[0]["content"] += (
            "\nWrite only the explanation without JSON. For a recipe, FIX or PY request, "
            "output just that line. Never include private reasoning."
        )
    from mlx_lm import load, stream_generate
    from mlx_lm.sample_utils import make_sampler

    model, tokenizer = load(str(base), adapter_path=str(adapter), tokenizer_config={"trust_remote_code": False})
    prompt = tokenizer.apply_chat_template(turns, add_generation_prompt=True,
                                           enable_thinking=False, return_dict=False)
    if len(prompt) > 8192:
        raise ValueError("Shorten the context")
    fragments = []
    for part in stream_generate(model, tokenizer, prompt, max_tokens=1024, sampler=make_sampler(temp=0)):
        fragments.append(part.text)
        if part.finish_reason == "stop":
            answer = final_text("".join(fragments))
            if answer.startswith(("{", "```json")):
                # Validate an already structured answer in the parent. Never
                # auto-close incomplete JSON or show it as a successful turn.
                sys.stdout.write(answer)
            else:
                sys.stdout.write(json.dumps({"explanation": answer, "question": ""}))
            return
    raise ValueError("Reply truncated")


if __name__ == "__main__":
    main()
