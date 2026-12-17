# Free local storyteller (Ollama)

Animeverse can tell stories with a model that runs on your own computer, through
[Ollama](https://ollama.com). It costs nothing and has no daily limit. Claude
stays available: pick the storyteller in **Settings → Storyteller**.

## How it works

The game's server (Next.js) sends each story turn to Ollama at `LOCAL_AI_URL`
(default `http://localhost:11434`). So the simplest setup is to run the game on
the same computer as Ollama with `npm run dev`. The browser never talks to
Ollama directly, so no CORS or `OLLAMA_ORIGINS` setup is needed.

## Setup (about 15 minutes, mostly downloading)

1. **Install Ollama** from https://ollama.com/download (Windows, macOS or Linux)
   and start it. It runs in the background on port 11434.
2. **Download a model** in a terminal. Pick one from the table below, e.g.:
   ```
   ollama pull qwen3:8b
   ```
3. **Tell the game to use it.** In `.env.local` add:
   ```
   LOCAL_AI_MODEL=qwen3:8b
   ```
   Leave `ANTHROPIC_API_KEY` in place if you want to keep Claude as an option.
   If you remove it, the local model becomes the default for everyone.
4. **Run the game** with `npm run dev` and open http://localhost:3000.
5. In **Settings → Storyteller** choose **Local model, free**, save, then press
   **Test AI connection**.

## Which model?

Story turns are long, structured replies, so bigger models write better and
make fewer mistakes, but they need more memory and are slower.

| Your computer | Model to pull | Notes |
|---|---|---|
| 8 GB RAM, no graphics card | `qwen3:4b` | Works, but slow and simpler stories. |
| 16 GB RAM, or a GPU with 8 GB | `qwen3:8b` | **Start here.** Good balance. |
| GPU with 12–16 GB (e.g. RTX 4070/4080), or a Mac with 24 GB+ | `qwen3:14b` | Noticeably better writing. |
| GPU with 24 GB (e.g. RTX 3090/4090), or a Mac with 32 GB+ | `qwen3:30b` or `qwen3:32b` | Closest to Claude quality. |

Other good choices: `gemma3:12b`, `mistral-nemo` (12B). Change models any time
by pulling another one and updating `LOCAL_AI_MODEL`, then restarting the game.

## Settings

| Variable | Default | What it does |
|---|---|---|
| `LOCAL_AI_MODEL` | (unset) | The Ollama model name. Setting it turns the local storyteller on. |
| `LOCAL_AI_URL` | `http://localhost:11434` | Where Ollama is. |
| `LOCAL_AI_CONTEXT_TOKENS` | `16384` | How much story the model reads per turn. Lower it (e.g. `8192`) if turns fail with out-of-memory errors; raise it on a big GPU for better memory of long stories. |
| `LOCAL_AI_TIMEOUT_MS` | `300000` (5 min) | How long to wait for one reply. On an 8 GB computer with no graphics card a story turn can take about 4 minutes, so set e.g. `1200000` (20 min). |
| `LOCAL_AI_API_KEY` | (unset) | Sent as a bearer token, only for a protected tunnel (below). |

## Troubleshooting

- **"didn't respond … Is Ollama running?"**: start the Ollama app, or run `ollama serve`.
- **"isn't installed. Run: ollama pull …"**: the model name in `LOCAL_AI_MODEL` hasn't been downloaded.
- **"didn't respond (it took too long to answer)"** on a slow computer: raise `LOCAL_AI_TIMEOUT_MS`.
- **Turns are very slow**: try a smaller model, or lower `LOCAL_AI_CONTEXT_TOKENS`. The first turn after starting also loads the model into memory.
- **"didn't match the required schema" errors**: small models sometimes get the story format wrong. The game retries once automatically; if it keeps happening, use a bigger model.
- **Image analysis** (describing uploaded character art) needs a vision model such as `gemma3:12b` or `qwen2.5vl:7b`. With a text-only model, use Claude for that step or skip it.

## The game is hosted on Vercel?

A server in the cloud can't reach `localhost` on your computer. Either play
with the game running locally (above), or expose Ollama through a tunnel
(e.g. Cloudflare Tunnel or ngrok) protected by a token, and set `LOCAL_AI_URL`
to the tunnel address and `LOCAL_AI_API_KEY` to the token. Running locally is
simpler and keeps everything on your machine.
