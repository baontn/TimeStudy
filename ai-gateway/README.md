# Time Study AI gateway (runs on a PC inside the factory)

```
Phone (Time Study app) --HTTPS, factory Wi-Fi--> gateway.py --HTTP, same PC--> llama-server + Qwen model
```

* Study data goes only from the phone to this PC. Nothing is sent to the internet.
* The instructions given to the model are inside `gateway.py`, so phones cannot use it as a general chatbot.
* The model only **explains** numbers the app already calculated. It never calculates.

## 1. What PC
Qwen4-A3B-35B is a mixture-of-experts model: ~35B parameters in total but only ~3.8B active per token, so it runs about as fast
as a small model, **but all the weights must fit in memory**. Rule of thumb: free RAM (or GPU memory) ≥ size of the `.gguf` file
+ about 4 GB. Check the file size on the model page and pick a quantisation that fits (Q4 is the usual choice).
A GPU is optional; on CPU expect longer answers (tens of seconds). Windows, Linux or macOS all work.

## 2. Run the model
Download a `llama.cpp` release (it contains `llama-server`) and the model's GGUF file from the Qwen4 page on Hugging Face, then:

```bash
llama-server -m Qwen4-A3B-35B-Q4.gguf --host 127.0.0.1 --port 8080 -c 8192
```
(use your real file name; `127.0.0.1` keeps the model reachable from this PC only). Ollama, vLLM or SGLang also work: set `[model] url`.

## 3. Run the gateway
```bash
cp gateway.ini.example gateway.ini        # edit: token, allow_origin, cert paths
python3 gateway.py gateway.ini
```
Python 3.8+, no extra packages. Make both programs start automatically (Windows: Task Scheduler "at startup"; Linux: systemd).

## 4. HTTPS the phones trust  (the important step)
The app is an HTTPS page, so browsers refuse to call a plain `http://` address. The gateway needs a certificate that the phones
already trust. Choose one:
1. **Best:** ask IT for an internal name (for example `ai.<company-domain>`) pointing to this PC's fixed IP, and a certificate for it
   from the company CA (already trusted by managed phones) or a public certificate issued by DNS validation. Put the files in `cert.pem` / `key.pem`.
2. **Test only:** `openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 365 -subj "/CN=ai-pc" -addext "subjectAltName=DNS:ai-pc,IP:192.168.1.50"`
   then install `cert.pem` as a trusted certificate on each phone. Fine for trying it on one or two phones.

Give the PC a **fixed IP** and open port 8443 in its firewall for the factory network only (not the internet).

## 5. Connect the app
App home screen → **🤖 AI assistant** → address `https://ai.<company-domain>:8443`, the token from `gateway.ini` → **Test connection**.
Then open a saved study → **🤖 Explain with AI**.

## Notes
* Android Chrome may ask once for permission to reach "devices on the local network". Allow it.
* Requests are logged by line only (time, IP, status). Study contents are never written to the log.
* Limits: 6 requests per minute per phone, 2 answers at the same time, 64 KB per request.
* Change the wording or length of the answer by editing `PROMPT` in `gateway.py`. Restart the gateway after editing.
* Test before trusting Vietnamese quality: open 3–4 real studies and read the answers with the line supervisor.
