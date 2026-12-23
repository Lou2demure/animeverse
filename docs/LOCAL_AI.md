# Free local model for image descriptions (Ollama)

Stories never use AI. The one optional AI feature is **Describe with AI** on a character's artwork, which suggests a text description of an uploaded image. It can run for free on your own computer through [Ollama](https://ollama.com).

1. Install Ollama and start it (port 11434).
2. Download a model that can see images: `ollama pull gemma3:12b` (or `qwen2.5vl:7b`).
3. In `.env.local` set `LOCAL_AI_MODEL=gemma3:12b` and restart the app.
4. In **Settings → AI image descriptions** choose **Local model, free** and save.

| Variable | Default | What it does |
|---|---|---|
| `LOCAL_AI_MODEL` | (unset) | The Ollama model name. Setting it turns the option on. |
| `LOCAL_AI_URL` | `http://localhost:11434` | Where Ollama is, as seen from the app's server. |
| `LOCAL_AI_CONTEXT_TOKENS` | `16384` | Context size. Lower it on out-of-memory errors. |
| `LOCAL_AI_TIMEOUT_MS` | `300000` | How long to wait for a reply. |
| `LOCAL_AI_API_KEY` | (unset) | Sent as a bearer token, only for a protected tunnel. |

A server in the cloud (Vercel) can't reach `localhost` on your computer. Run the app locally for this, or expose Ollama through a token-protected tunnel.
