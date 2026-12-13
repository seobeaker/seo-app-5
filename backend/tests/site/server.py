"""A tiny local test site: static page, JavaScript-built page, bot challenge, slow page, robots.txt.

Run on its own for manual checks:  python tests/site/server.py 8765
"""
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROBOTS = """User-agent: *
Disallow: /admin/

User-agent: GPTBot
Disallow: /

User-agent: Google-Extended
Disallow: /

Sitemap: http://localhost/sitemap.xml
"""

STATIC = """<!DOCTYPE html><html lang="en-AU"><head><meta charset="utf-8">
<title>Static clinic page</title>
<meta name="description" content="A plain server-rendered page.">
<link rel="canonical" href="/static">
<meta name="robots" content="index, follow">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Dentist","name":"Static Clinic","address":{"@type":"PostalAddress","streetAddress":"1 Main St"}}</script>
</head><body><header><nav><a href="/">Home</a> <a href="/about">About</a></nav></header>
<main><h1>Kids dentist in Richmond</h1>
<p>Gentle check-ups for children aged 0 to 17, with dentists who are used to nervous first-timers.</p>
<h2>Prices</h2><p>A check-up and clean costs one hundred and eighty nine dollars, or nothing with the Child Dental Benefits Schedule.</p>
</main><footer>1 Main St, Richmond</footer></body></html>"""

JS = """<!DOCTYPE html><html lang="en-AU"><head><meta charset="utf-8">
<title>JS clinic page</title><meta name="description" content="Most of this page is built by JavaScript.">
<link rel="canonical" href="/js"><meta name="robots" content="index, follow, max-snippet:-1">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Dentist","name":"JS Clinic"}</script>
</head><body><nav aria-label="Breadcrumb"><ol itemscope itemtype="https://schema.org/BreadcrumbList">
<li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><a itemprop="item" href="/"><span itemprop="name">Home</span></a><meta itemprop="position" content="1"></li></ol></nav>
<main><h1>Kids dentist in Richmond</h1><p>Gentle check-ups for children aged 0 to 17.</p>
<div id="faq-root"></div><div id="reviews-root" data-nosnippet></div></main>
<div id="cookie" style="position:fixed;bottom:0;left:0;right:0;background:#eee;z-index:9999">We use cookies to improve your visit. <button>Accept</button></div>
<script>
setTimeout(function(){
 document.getElementById('faq-root').innerHTML = '<h2>Frequently asked questions</h2><h3>What age should my child first see a dentist?</h3><p>Around their first birthday, or within six months of the first tooth coming through.</p><h3>Is the benefits schedule really free here?</h3><p>Yes. If your child is eligible we bulk bill every item, so there is no gap to pay on the day.</p>';
 document.getElementById('reviews-root').innerHTML = '<h2>What parents say</h2><p>Rated 4.9 from 312 reviews. Our son was terrified of dentists and now he asks when he can come back.</p>';
 var s = document.createElement('script'); s.type = 'application/ld+json';
 s.text = JSON.stringify({"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"What age?","acceptedAnswer":{"@type":"Answer","text":"Around one."}}]});
 document.head.appendChild(s);
}, 300);
</script></body></html>"""

SWAP = """<!DOCTYPE html><html lang="en"><head><title>Payroll software</title></head><body>
<main><h1>Payroll software for small business</h1><p>Pay your team on time, every time, with automatic tax and super.</p>
<div id="price"><p>Loading our latest prices, please wait.</p></div>
<p>Trusted by thousands of Australian businesses.</p></main>
<script>setTimeout(function(){document.getElementById('price').innerHTML='<h2>Pricing</h2><p>Plans start at nine dollars per employee per month, billed monthly.</p>';},200);</script>
</body></html>"""

CHALLENGE = """<!DOCTYPE html><html><head><title>Just a moment...</title></head><body>
<div id="challenge-platform">Checking your browser before accessing the site.</div></body></html>"""



def _guide() -> str:
    nav = "".join(f'<li><a href="/c/{i}">Cover option {i}</a></li>' for i in range(1, 25))
    intro = ("Ambulance cover pays for emergency trips to hospital when you need them most. "
             "Without it, a single emergency trip can cost more than $1,200 in some states. ")
    detail = " ".join(f"Point {i}: members can claim for emergency transport in any state, and the claim is paid directly to the ambulance service within 10 business days." for i in range(1, 12))
    howto = " ".join(f"Step {i} of the claim is simple and you can do it online or in the app at any time." for i in range(1, 9))
    return f"""<html><head><title>Ambulance cover guide</title></head><body>
<header><nav><ul>{nav}</ul></nav></header>
<main><h1>Ambulance cover guide</h1><p>{intro * 3}</p>
<h2>How much does ambulance cover cost?</h2><p>Basic ambulance cover costs $9.50 a week for singles and $19.00 a week for families in 2026.</p>
<h2>What is included</h2><p>{detail}</p><p>{detail}</p>
<h3>Is air ambulance included?</h3><p>Yes, air ambulance trips are included when a doctor says it is medically necessary.</p>
<h2>How to claim</h2><p>{howto}</p>
<h2>Prices</h2><table><tr><th>Plan</th><th>Single</th><th>Family</th></tr><tr><td>Basic</td><td>$9.50</td><td>$19.00</td></tr><tr><td>Plus</td><td>$14.00</td><td>$28.00</td></tr></table>
<p>The excess is $750 per hospital admission for adults, and there is no excess for children under 18 on a family policy.</p>
</main><footer>{"".join(f'<a href="/f/{i}">Footer link {i}</a> ' for i in range(1, 20))}</footer></body></html>"""


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype="text/html; charset=utf-8", headers=None):
        b = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(b)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        p = self.path.split("?")[0]
        if p == "/robots.txt":
            return self._send(200, ROBOTS, "text/plain")
        if p == "/static":
            return self._send(200, STATIC, headers={"X-Robots-Tag": "max-image-preview:large"})
        if p == "/old":
            self.send_response(301); self.send_header("Location", "/js"); self.end_headers(); return
        if p == "/js":
            return self._send(200, JS)
        if p == "/swap":
            return self._send(200, SWAP)
        if p == "/guide":
            return self._send(200, _guide())
        if p == "/blocked":
            return self._send(403, CHALLENGE, headers={"cf-mitigated": "challenge"})
        if p == "/slow":
            # Raw HTML comes back at once; the browser hangs on a script that never finishes loading.
            return self._send(200, '<html><head><title>Slow</title><script src="/hang.js"></script></head><body><h1>Slow page</h1><p>Raw text is here.</p></body></html>')
        if p == "/hang.js":
            time.sleep(120)
            return self._send(200, "", "application/javascript")
        return self._send(404, "<h1>Not found</h1>")


def start(port=0):
    srv = ThreadingHTTPServer(("127.0.0.1", port), H)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


if __name__ == "__main__":
    s = start(int(sys.argv[1]) if len(sys.argv) > 1 else 8765)
    print(f"Test site on http://localhost:{s.server_port}")
    threading.Event().wait()
