#!/usr/bin/env python3
"""Time Study AI gateway - runs on a PC inside the factory, in front of a local language model.

Phones (Time Study app) --HTTPS--> this gateway --HTTP, same PC--> llama-server / Ollama / vLLM (OpenAI-compatible)

* Nothing leaves the factory network: the model runs on this PC, the gateway sends nothing anywhere else.
* The system prompt lives HERE, so a phone cannot use the gateway as a general chatbot.
* One shared token (X-Token header), request size limit, per-IP rate limit, no request bodies in the log.
* Python 3.8+, standard library only.   Usage:  python3 gateway.py [gateway.ini]
"""
import configparser, hmac, json, ssl, sys, threading, time, urllib.request, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CFG = configparser.ConfigParser()
CFG.read_dict({'server': {'host': '0.0.0.0', 'port': '8443', 'cert': 'cert.pem', 'key': 'key.pem', 'token': 'CHANGE-ME',
                          'allow_origin': 'https://baontn.github.io', 'max_body_kb': '64', 'per_minute': '6', 'concurrent': '2'},
               'model': {'url': 'http://127.0.0.1:8080/v1/chat/completions', 'name': 'qwen', 'temperature': '0.2',
                         'max_tokens': '700', 'reasoning_effort': 'low', 'timeout': '110'}})

PROMPT = {
 'en': """You are a senior industrial engineer in a garment factory. You are given the measured result of ONE time study of a sewing line, as JSON.
Rules: use ONLY the numbers in the JSON; never calculate new figures, never invent data. If something is missing, say so.
Write for a busy line supervisor: plain words, short lines, max 180 words, no tables.
1) Verdict - one line: is the line on target? (linePcsPerHour vs targetPcsPerHour, efficiencyPct, balancePct).
2) Bottleneck - which operation(s) and who works on them; why they limit the line (use pcsPerHour / people / needed).
3) Three concrete actions, most useful first. Use suggestedMoves when present; otherwise people/needed per operation.
4) If dataQuality has issues, add one line saying how far the numbers can be trusted.""",
 'vi': """Bạn là kỹ sư công nghiệp (IE) cấp cao trong nhà máy may. Bạn nhận kết quả đo của MỘT nghiên cứu thời gian chuyền may, dạng JSON.
Quy tắc: CHỈ dùng số trong JSON; không tự tính số mới, không bịa dữ liệu. Thiếu gì thì nói thiếu.
Viết cho tổ trưởng bận rộn: từ ngữ đơn giản, câu ngắn, tối đa 180 từ, không dùng bảng.
1) Kết luận - một dòng: chuyền có đạt mục tiêu không? (linePcsPerHour so với targetPcsPerHour, efficiencyPct, balancePct).
2) Điểm nghẽn - công đoạn nào và ai đang làm; vì sao chúng giới hạn chuyền (dùng pcsPerHour / people / needed).
3) Ba việc cụ thể nên làm, việc hữu ích nhất trước. Dùng suggestedMoves nếu có; nếu không thì dùng people/needed của từng công đoạn.
4) Nếu dataQuality có vấn đề, thêm một dòng nói mức độ tin cậy của số liệu."""}

hits, hits_lock, slots = {}, threading.Lock(), None


def log(*a): print(time.strftime('%Y-%m-%d %H:%M:%S'), *a, flush=True)


def limited(ip):
    now, per = time.time(), int(CFG['server']['per_minute'])
    with hits_lock:
        q = [t for t in hits.get(ip, []) if now - t < 60]
        if len(q) >= per: hits[ip] = q; return True
        q.append(now); hits[ip] = q
    return False


def ask_model(lang, data):
    m = CFG['model']
    body = {'model': m['name'], 'temperature': float(m['temperature']), 'max_tokens': int(m['max_tokens']), 'stream': False,
            'messages': [{'role': 'system', 'content': PROMPT[lang]},
                         {'role': 'user', 'content': 'STUDY (JSON):\n' + json.dumps(data, ensure_ascii=False, separators=(',', ':'))}]}
    if m.get('reasoning_effort'): body['reasoning_effort'] = m['reasoning_effort']       # servers that do not know it ignore it
    req = urllib.request.Request(m['url'], json.dumps(body).encode(), {'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=int(m['timeout'])) as r:
        j = json.load(r)
    text = (j['choices'][0]['message'].get('content') or '').strip()
    if '</think>' in text: text = text.split('</think>')[-1].strip()                        # drop visible reasoning, if any
    return text


class H(BaseHTTPRequestHandler):
    server_version = 'TimeStudyAI'
    def log_message(self, fmt, *a): log(self.client_address[0], fmt % a)             # request line only, never the body

    def cors(self):
        o = self.headers.get('Origin', '')
        if o and o == CFG['server']['allow_origin'].rstrip('/'):
            self.send_header('Access-Control-Allow-Origin', o); self.send_header('Vary', 'Origin')
            self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-Token')
            self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
            self.send_header('Access-Control-Allow-Private-Network', 'true')               # Chrome: public page -> private address
            self.send_header('Access-Control-Max-Age', '600')

    def reply(self, code, obj):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code); self.cors()
        self.send_header('Content-Type', 'application/json; charset=utf-8'); self.send_header('Content-Length', str(len(b)))
        self.end_headers(); self.wfile.write(b)

    def authed(self):
        return hmac.compare_digest(self.headers.get('X-Token', ''), CFG['server']['token'])

    def do_OPTIONS(self):
        self.send_response(204); self.cors(); self.send_header('Content-Length', '0'); self.end_headers()

    def do_GET(self):
        if self.path != '/health': return self.reply(404, {'error': 'not found'})
        if not self.authed(): return self.reply(401, {'error': 'bad token'})
        self.reply(200, {'ok': True, 'model': CFG['model']['name']})

    def do_POST(self):
        if self.path != '/explain': return self.reply(404, {'error': 'not found'})
        if not self.authed(): return self.reply(401, {'error': 'bad token'})
        if limited(self.client_address[0]): return self.reply(429, {'error': 'too many requests'})
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > int(CFG['server']['max_body_kb']) * 1024: return self.reply(413, {'error': 'request too large'})
        try:
            req = json.loads(self.rfile.read(n)); lang = 'vi' if req.get('lang') == 'vi' else 'en'; data = req['data']
            assert isinstance(data, dict)
        except Exception: return self.reply(400, {'error': 'bad request'})
        if not slots.acquire(blocking=False): return self.reply(429, {'error': 'model busy'})
        try:
            t0 = time.time(); text = ask_model(lang, data); log('answered in %.1fs' % (time.time() - t0))
            self.reply(200, {'text': text})
        except (urllib.error.URLError, OSError) as e: log('model error:', e); self.reply(502, {'error': 'model not reachable'})
        except Exception as e: log('error:', repr(e)); self.reply(500, {'error': 'model error'})
        finally: slots.release()


def main():
    global slots
    CFG.read(sys.argv[1] if len(sys.argv) > 1 else 'gateway.ini')
    s = CFG['server']
    if s['token'] in ('', 'CHANGE-ME'): sys.exit('Set a long random token in gateway.ini ([server] token).')
    slots = threading.Semaphore(int(s['concurrent']))
    srv = ThreadingHTTPServer((s['host'], int(s['port'])), H)
    if s['cert']:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain(s['cert'], s['key']); srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
    log('Time Study AI gateway on %s:%s ->' % (s['host'], s['port']), CFG['model']['url'])
    try: srv.serve_forever()
    except KeyboardInterrupt: pass

if __name__ == '__main__': main()
