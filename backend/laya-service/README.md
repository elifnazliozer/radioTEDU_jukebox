# Laya lyrics classifier (optional)

The backend can ask [Laya](https://huggingface.co/convaiinnovations/laya) whether a song's lyrics are mostly
profane. It is a second check on top of the keyword filter in `src/modules/catalog/moderation/profanity.ts`.

## How the check works

1. A song is queued, and the lyrics come from LRCLIB (already in place).
2. The keyword filter runs first. A hit blocks the song immediately.
3. If no keyword matches and `LAYA_URL` is set, the lyrics are cut into chunks of 4 lines and sent to Laya
   with the question "does this text contain profanity?".
4. A chunk counts as profane when Laya's probability is at least `LAYA_CHUNK_THRESHOLD` (0.5).
5. The song is blocked when the share of profane chunks is strictly above `LAYA_BLOCK_RATIO` (0.5, i.e. 50% + 1).
6. If Laya is down, times out or answers badly, the keyword result stands. The filter never opens up because of it.

Laya is a general decision model and was only spot-checked on Turkish (clean text was recognised reliably, Turkish
profanity only partly). That is why it supports the keyword filter instead of replacing it.

## Limits to know

- At most 40 chunks (160 lines) are scored per song, evenly sampled beyond that. laya-serve itself rejects more than
  64 states per request, so this is also a hard ceiling. Chunks are cut at 800 characters.
- Each check takes about 0.3 to 3 seconds on a 20-core CPU and up to about 7 seconds in the worst case. On a slower
  machine raise `LAYA_TIMEOUT_MS`; a timeout only means the keyword filter decides alone.
- At most 2 requests go to the service at once; the rest wait their turn.
- Detection quality differs by language. In a spot check with 39 profane sentences in 13 languages, 32 were caught;
  Arabic and Hindi were weakest. Clean sentences were never flagged. Languages other than Turkish and English have
  no keyword list, so the model is their only check there.
- Raising the chunk threshold or lowering it did not help on real songs, so 0.5 is the default.

## Run the service

Python 3.10+ is required. The multilingual checkpoint (about 650 MB) downloads on first start.

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
$env:LAYA_MODELS = "multilingual"
$env:LAYA_HOST = "127.0.0.1"
$env:LAYA_API_KEY = "<a long random secret>"
.venv\Scripts\laya-serve.exe
```

Then set these in the backend `.env` and restart it:

```
LAYA_URL=http://127.0.0.1:8000
LAYA_API_KEY=<the same secret>
```

Check it with `GET http://127.0.0.1:8000/health`. Leave `LAYA_URL` empty to turn the model check off.
