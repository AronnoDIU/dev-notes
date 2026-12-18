# Presentation probe page: a CSS-animated bar (top lane) and a rAF-driven bar
# (bottom lane), both moving 1200 px/s, in a bare WebKitGTK window. Run via run.sh.
import sys, gi
gi.require_version('Gtk','3.0'); gi.require_version('WebKit2','4.1')
from gi.repository import Gtk, WebKit2, GLib
HTML = """<!doctype html><html><body style="margin:0;background:#000;overflow:hidden">
<style>
.lane{position:absolute;left:0;width:1300px;height:140px}
.bar{position:absolute;top:0;left:0;width:24px;height:140px;background:#fff;will-change:transform}
#css{animation:m 1s linear infinite}
@keyframes m{from{transform:translateX(0)}to{transform:translateX(1200px)}}
</style>
<div class=lane style="top:0"><div class=bar id=css></div></div>
<div class=lane style="top:160px"><div class=bar id=raf></div></div>
<script>
const b=document.getElementById('raf');
function f(t){b.style.transform='translateX('+((t*1.2)%1200)+'px)';requestAnimationFrame(f)}
requestAnimationFrame(f);
</script></body></html>"""
w = Gtk.Window(title="wkprobe"); w.set_decorated(False); w.set_default_size(1300, 300)
v = WebKit2.WebView(); v.load_html(HTML, "about:blank"); w.add(v)
w.connect("destroy", Gtk.main_quit); w.show_all(); w.move(100, 100)
GLib.timeout_add_seconds(int(sys.argv[1]) if len(sys.argv) > 1 else 12, Gtk.main_quit)
Gtk.main()
