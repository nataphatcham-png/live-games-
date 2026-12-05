const http = require('http');
const fs = require('fs');
const path = require('path');
const lib = require('tiktok-live-connector');

const PORT = process.env.PORT || 3000;
const rooms = new Map(); // username တစ်ခုစီအတွက် အခန်းတစ်ခန်း

// game မြင်ကွင်းထဲ server နဲ့ ချိတ်တဲ့ code ထည့်ပေးခြင်း
const CLIENT = `<script>
var q = new URLSearchParams(location.search);
var pick = document.querySelector('[data-t="' + q.get('game') + '"]');
if (pick) pick.click();
document.getElementById('bar').style.display = 'none';
resize();
var es = new EventSource('/events?user=' + encodeURIComponent(q.get('user')));
es.onmessage = function (e) {
  var m = JSON.parse(e.data);
  if (m.type === 'chat') onComment(m.name, m.text);
  if (m.type === 'gift') onGift(m.name);
  if (m.type === 'status') note(m.text);
};
</script></body>`;

const nameOf = d => (d.user && (d.user.nickname || d.user.uniqueId)) || d.nickname || d.uniqueId || 'Viewer';

function getRoom(user) {
  if (rooms.has(user)) return rooms.get(user);
  const room = { clients: new Set(), status: 'TikTok ချိတ်နေပါတယ်', timer: null, tiktok: null, closed: false };
  rooms.set(user, room);

  const send = msg => { for (const res of room.clients) res.write('data: ' + JSON.stringify(msg) + '\n\n'); };
  const setStatus = text => { room.status = text; console.log(user, text); send({ type: 'status', text }); };
  const retry = () => {
    if (room.timer || room.closed) return;
    room.timer = setTimeout(() => { room.timer = null; connect(); }, 30000);
  };

  function connect() {
    const Connection = lib.TikTokLiveConnection || lib.WebcastPushConnection;
    const tiktok = room.tiktok = new Connection(user);
    tiktok.on('chat', d => send({ type: 'chat', name: nameOf(d), text: d.comment || d.content || '' }));
    tiktok.on('gift', d => {
      const giftType = (d.giftDetails && d.giftDetails.giftType) || d.giftType;
      if (giftType === 1 && !d.repeatEnd) return; // streak မပြီးသေး
      send({ type: 'gift', name: nameOf(d) });
    });
    tiktok.on('disconnected', () => { setStatus('ချိတ်ဆက်မှု ပြတ်သွားပါတယ်'); retry(); });
    tiktok.on('error', e => console.log('error', (e && e.message) || e));
    tiktok.connect()
      .then(() => { if (room.closed) return tiktok.disconnect(); setStatus('TikTok LIVE ချိတ်ပြီးပါပြီ'); })
      .catch(e => {
        console.log((e && e.message) || e);
        setStatus('ချိတ်မရသေးပါ၊ ၃၀ စက္ကန့်နေ ပြန်စမ်းမယ်');
        retry();
      });
  }
  connect();
  return room;
}

function closeRoom(user, room) {
  room.closed = true;
  clearTimeout(room.timer);
  rooms.delete(user);
  if (room.tiktok && room.tiktok.disconnect) room.tiktok.disconnect();
}

const page = file => fs.readFileSync(path.join(__dirname, file), 'utf8');

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const user = (url.searchParams.get('user') || '').replace('@', '').trim().toLowerCase();
  const valid = /^[a-z0-9._]{2,30}$/.test(user);

  if (url.pathname === '/events') {
    if (!valid || (!rooms.has(user) && rooms.size >= 20)) { res.writeHead(400); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const room = getRoom(user);
    res.write('data: ' + JSON.stringify({ type: 'status', text: room.status }) + '\n\n');
    room.clients.add(res);
    req.on('close', () => {
      room.clients.delete(res);
      if (!room.clients.size) closeRoom(user, room);
    });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  if (url.pathname === '/play' && valid) return res.end(page('index.html').replace('</body>', () => CLIENT));
  res.end(page('home.html'));
}).listen(PORT, () => console.log('Server port ' + PORT));

setInterval(() => {
  for (const room of rooms.values()) for (const res of room.clients) res.write(': ping\n\n');
}, 20000);
