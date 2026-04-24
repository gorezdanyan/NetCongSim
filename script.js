const NC = document.getElementById('netCanvas');
const cx = NC.getContext('2d');
const CC = document.getElementById('chartCanvas');
const cc = CC.getContext('2d');

let running = false,
simTmr = null,
tick = 0,
selNode = null;
let nodes = [],
links = [],
acoaSaved = 0;
const HIS = 120;
let tputH = new Array(HIS).fill(100),
lossH = new Array(HIS).fill(0);

// filling the panel
function resizeCanvas() {
	const p = NC.parentElement;
	NC.width = p.clientWidth;
	NC.height = p.clientHeight - 32; //for header
}

function newTopo() {
	resizeCanvas();
	W = NC.width,
	H = NC.height;
	n = 7 + Math.floor(Math.random() * 4);
	nodes = [];
	links = [];
	selNode = null;
	for (let i = 0; i < n; i++) {
		const a = (i / n) * Math.PI * 2 - Math.PI / 2;
		const r = 0.28 + Math.random() * 0.1;
		nodes.push({
			id: i,
			x: W / 2 + Math.cos(a) * W * r + (Math.random() - .5) * 60,
			y: H / 2 + Math.sin(a) * H * r * .82 + (Math.random() - .5) * 50,
			load: 0,
			queue: 0,
			state: 'ok',
			cwnd: 10,
			ssthresh: 64,
			label: 'R' + i,
			type: i === 0 ? 'gateway' : (Math.random() < .3 ? 'host' : 'router')
		});
	}
	for (let i = 1; i < n; i++) addL(i, Math.floor(Math.random() * i));
	for (let k = 0; k < Math.floor(n * .7); k++) {
		const a = Math.floor(Math.random() * n),
			b = Math.floor(Math.random() * n);
		if (a !== b) addL(a, b);
	}
	document.getElementById('sN').textContent = n;
	updMetrics();
	log('info', 'Տոպոլոգիա: ' + n + ' Հանգույց, ' + links.length + ' Ալիք');
	draw();
}

function addL(a, b) {
	if (links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a))) return;
	links.push({
		a,
		b,
		bw: 50 + Math.floor(Math.random() * 150),
		load: 0,
		state: 'ok',
		pkts: []
	});
}

function toggleSim() {
	running = !running;
	const btn = document.getElementById('btnStart');
	if (running) {
		btn.innerHTML = '&#9646;&#9646; ԿԱՆԳ';
		simTmr = setInterval(step, 80);
		log('info', 'Սիմուլյացիան գործարկվում է');
	} else {
		btn.innerHTML = '&#9654; ՍԿԻԶԲ';
		clearInterval(simTmr);
		log('info', 'Կանգ');
	}
}

function resetSim() {
	running = false;
	clearInterval(simTmr);
	document.getElementById('btnStart').innerHTML = '&#9654; ՍԿԻԶԲ';
	nodes.forEach(n => {
		n.load = 0;
		n.queue = 0;
		n.state = 'ok';
		n.cwnd = 10;
		n.ssthresh = 64;
		delete n._acoa;
		delete n._cod;
	});
	links.forEach(l => {
		l.load = 0;
		l.state = 'ok';
		l.pkts = [];
	});
	acoaSaved = 0;
	tputH = new Array(HIS).fill(100);
	lossH = new Array(HIS).fill(0);
	tick = 0;
	updStats();
	updMetrics();
	draw();
	drawChart();
	log('info', 'Վերակայումը կատարված է');
}

function injectCong() {
	const t = [...nodes].sort(() => Math.random() - .5).slice(0, 2 + Math.floor(Math.random() * 2));
	t.forEach(n => {
		n.load = .85 + Math.random() * .15;
		n.queue = +document.getElementById('sQueue').value * .9;
		n.state = 'crit';
		log('crit', 'Գերբեռվածություն ' + n.label + ': ' + Math.round(n.queue) + ' փթթ');
	});
}

function step() {
	tick++;
	const lb = +document.getElementById('sLoad').value / 100;
	const qm = +document.getElementById('sQueue').value;
	const rs = +document.getElementById('sRecov').value / 100;
	const al = document.getElementById('algoSel').value;
	nodes.forEach(n => {
		n.load = Math.max(0, Math.min(1, n.load + (Math.random() - .47) * .06 * (1 + lb) + lb * .005));
		if (n.load > .7) n.queue = Math.min(qm, n.queue + (n.load - .7) * 20);
		else n.queue = Math.max(0, n.queue - rs * 8);
		doAlgo(n, al, qm, rs);
		const r = n.queue / qm;
		n.state = r > .85 ? 'crit' : r > .5 ? 'warn' : 'ok';
	});
	links.forEach(l => {
		const a = nodes[l.a],
			b = nodes[l.b];
		l.load = Math.min(1, (a.load + b.load) / 2 + (Math.random() - .5) * .05);
		l.state = l.load > .9 ? 'crit' : l.load > .65 ? 'warn' : 'ok';
		if (Math.random() < l.load * .6) l.pkts.push({
			t: 0,
			d: Math.random() < .5 ? 1 : -1
		});
		l.pkts = l.pkts.map(p => ({
			...p,
			t: p.t + .04 + l.load * .02
		})).filter(p => p.t <= 1);
	});
	const cg = nodes.filter(n => n.state !== 'ok').length;
	const tp = Math.max(0, 100 - cg * 12 - lb * 15);
	const ls = Math.min(100, cg * 8 + lb * 5);
	tputH.push(tp);
	tputH.shift();
	lossH.push(ls);
	lossH.shift();
	updStats(cg, ls, tp);
	updMetrics();
	draw();
	drawChart();
	if (tick % 25 === 0) autoLog(al, cg);
}

function doAlgo(n, al, qm, rs) {
	const r = n.queue / qm;
	if (al === 'aimd') {
		if (r > .8) {
			n.ssthresh = Math.max(2, n.cwnd / 2);
			n.cwnd = Math.max(1, n.cwnd * .5);
			n.load = Math.max(0, n.load - .08 * rs);
		} else if (r < .4) n.cwnd = Math.min(128, n.cwnd + 1);
	} else if (al === 'red') {
		if (r > .5) {
			const p = (r - .5) / .5;
			if (Math.random() < p * .3) {
				n.queue = Math.max(0, n.queue - 15 * rs);
				n.load = Math.max(0, n.load - .04 * rs * p);
			}
		}
	} else if (al === 'codel') {
		if (!n._cod) n._cod = {
			d: false,
			dn: 0
		};
		const c = n._cod,
			delay = r * 200;
		if (delay < 5) c.d = false;
		else if (!c.d) {
			c.d = true;
			c.dn = tick + 100;
		}
		if (c.d && tick >= c.dn) {
			n.queue = Math.max(0, n.queue - 20 * rs);
			n.load = Math.max(0, n.load - .05 * rs);
			c.dn = tick + 100 / Math.sqrt(1 + Math.max(0, tick - c.dn));
		}
	}  else if (al === 'acoa') {
		doacoa(n, qm, rs);
	}
}

function doacoa(n, qm, rs) {
	if (!n._acoa) n._acoa = {
		h: [],
		w: [.3, .4, .3],
		b: .1,
		pr: 0,
		tr: 0,
		ph: 'LEARN',
		lt: 0
	};
	const s = n._acoa,
		r = n.queue / qm;
	s.tr = .75 * s.tr + .25 * (r - s.pr);
	s.pr = r;
	const f = [r, n.load, Math.max(0, s.tr)];
	const tgt = r > .75 ? 1 : 0,
		pred = sig(dot(f, s.w) + s.b),
		err = tgt - pred;
	s.w = s.w.map((w, i) => w + .05 * err * f[i]);
	s.b += .05 * err * .1;
	s.h.push({
		r,
		pred
	});
	if (s.h.length > 20) s.h.shift();
	s.lt++;
	if (s.lt < 15) s.ph = 'LEARN';
	else if (pred < .35) s.ph = 'STABLE';
	else if (pred < .60) s.ph = 'PREDICT';
	else if (pred < .85 && r < .85) s.ph = 'MITIGATE';
	else s.ph = 'BALANCE';
	switch (s.ph) {
		case 'LEARN':
			if (r > .8) n.queue = Math.max(0, n.queue - 5 * rs);
			break;
		case 'STABLE':
			n.cwnd = Math.min(128, n.cwnd + 1.5);
			if (r > .5) n.queue = Math.max(0, n.queue - 3 * rs);
			break;
		case 'PREDICT': {
			const pre = (pred - .35) * 2;
			n.queue = Math.max(0, n.queue - pre * 18 * rs);
			n.load = Math.max(0, n.load - pre * .04 * rs);
			n.cwnd = Math.max(4, n.cwnd * (1 - pre * .1));
			reroute(n, pre * .4, rs);
			acoaSaved += Math.round(pre * 3);
			break;
		}
		case 'MITIGATE': {
			const sev = (pred - .6) / .4;
			if (Math.random() < sev * .5) {
				const d = Math.ceil(sev * 20 * rs);
				n.queue = Math.max(0, n.queue - d);
				acoaSaved += d;
			}
			n.ssthresh = Math.max(2, n.cwnd * .5);
			n.cwnd = Math.max(2, n.cwnd * (1 - sev * .4));
			n.load = Math.max(0, n.load - sev * .07 * rs);
			reroute(n, .7, rs);
			break;
		}
		case 'BALANCE':
			n.queue = Math.max(0, n.queue - 35 * rs);
			n.load = Math.max(0, n.load - .1 * rs);
			n.cwnd = Math.max(1, n.cwnd * .3);
			n.ssthresh = Math.max(2, n.cwnd);
			reroute(n, 1, rs);
			acoaSaved += 10;
			break;
	}
	if (tick % 4 === 0) updacoa(s, pred);
}

function reroute(n, ix, rs) {
	links.filter(l => l.a === n.id || l.b === n.id)
		.map(l => nodes[l.a === n.id ? l.b : l.a]).filter(nb => nb && nb.load < n.load - .1)
		.sort((a, b) => a.load - b.load).slice(0, 3).forEach((nb, i) => {
			const w = 1 / (i + 1),
				sh = ix * .015 * rs;
			n.load = Math.max(0, n.load - sh * w);
			nb.load = Math.min(1, nb.load + sh * w * .7);
		});
}

function sig(x) {
	return 1 / (1 + Math.exp(-x));
}

function dot(a, b) {
	return a.reduce((s, v, i) => s + v * b[i], 0);
}

function updacoa(s, pred) {
	const cols = {
		LEARN: '#4a5568',
		STABLE: '#a8ff3e',
		PREDICT: '#ffb830',
		MITIGATE: '#ff8c00',
		BALANCE: '#ff3d71'
	};
	const col = cols[s.ph] || '#c87aff';
	const pe = document.getElementById('acPh');
	if (pe) {
		pe.textContent = s.ph;
		pe.style.background = col + '22';
		pe.style.color = col;
		pe.style.borderColor = col + '66';
	}
	const pr = document.getElementById('acPred');
	if (pr) pr.textContent = (pred * 100).toFixed(1) + '%';
	const ba = document.getElementById('acBal');
	if (ba) {
		const ls = nodes.map(n => n.load),
			avg = ls.reduce((a, b) => a + b, 0) / ls.length;
		ba.textContent = (Math.sqrt(ls.reduce((a, b) => a + Math.pow(b - avg, 2), 0) / ls.length) * 100).toFixed(1) + '%';
	}
	const hn = {
		LEARN: 'Տվյալների հավաքում',
		STABLE: 'Կայուն փուլ',
		PREDICT: 'Կանխում, վերակայում',
		MITIGATE: 'RED+AIMD+երթուղի',
		BALANCE: 'Ցանցի վթարային կայունացում'
	};
	const he = document.getElementById('acHeur');
	if (he) he.textContent = hn[s.ph] || '—';
	const sv = document.getElementById('acSaved');
	if (sv) sv.textContent = acoaSaved + 'փթթ';
}

function sc(s) {
	return s === 'crit' ? '#ff3d71' : s === 'warn' ? '#ffb830' : '#00e5ff';
}

function draw() {
	const W = NC.width,
		H = NC.height;
	cx.clearRect(0, 0, W, H);
	// dark bg
	cx.fillStyle = '#0d1119';
	cx.fillRect(0, 0, W, H);
	// subtle grid
	cx.strokeStyle = '#161c28';
	cx.lineWidth = 1;
	for (let x = 0; x < W; x += 40) {
		cx.beginPath();
		cx.moveTo(x, 0);
		cx.lineTo(x, H);
		cx.stroke();
	}
	for (let y = 0; y < H; y += 40) {
		cx.beginPath();
		cx.moveTo(0, y);
		cx.lineTo(W, y);
		cx.stroke();
	}

	links.forEach(l => {
		const a = nodes[l.a],
			b = nodes[l.b];
		if (!a || !b) return;
		const col = sc(l.state);
		cx.strokeStyle = col;
		cx.globalAlpha = .15 + l.load * .5;
		cx.lineWidth = 1 + l.load * 3;
		cx.beginPath();
		cx.moveTo(a.x, a.y);
		cx.lineTo(b.x, b.y);
		cx.stroke();
		if (l.state !== 'ok') {
			cx.globalAlpha = .07;
			cx.lineWidth = 10;
			cx.beginPath();
			cx.moveTo(a.x, a.y);
			cx.lineTo(b.x, b.y);
			cx.stroke();
		}
		cx.globalAlpha = 1;
		l.pkts.forEach(p => {
			const t = p.d === 1 ? p.t : 1 - p.t;
			const px = a.x + (b.x - a.x) * t,
				py = a.y + (b.y - a.y) * t;
			cx.fillStyle = col;
			cx.globalAlpha = .8 - p.t * .5;
			cx.beginPath();
			cx.arc(px, py, 2.5, 0, Math.PI * 2);
			cx.fill();
		});
		cx.globalAlpha = 1;
		cx.fillStyle = '#3a4455';
		cx.font = '9px Courier New';
		cx.fillText(l.bw + 'M', (a.x + b.x) / 2 + 4, (a.y + b.y) / 2 - 3);
	});
	nodes.forEach(n => {
		const col = sc(n.state),
			r = n.type === 'gateway' ? 20 : n.type === 'host' ? 11 : 15;
		if (n.state !== 'ok') {
			const g = cx.createRadialGradient(n.x, n.y, r * .5, n.x, n.y, r * 2.5);
			g.addColorStop(0, col + '44');
			g.addColorStop(1, col + '00');
			cx.fillStyle = g;
			cx.beginPath();
			cx.arc(n.x, n.y, r * 2.5, 0, Math.PI * 2);
			cx.fill();
		}
		cx.fillStyle = '#111520';
		cx.beginPath();
		cx.arc(n.x, n.y, r, 0, Math.PI * 2);
		cx.fill();
		cx.strokeStyle = col;
		cx.lineWidth = selNode === n.id ? 2.5 : 1.5;
		cx.globalAlpha = selNode === n.id ? 1 : .7 + n.load * .3;
		cx.beginPath();
		cx.arc(n.x, n.y, r, 0, Math.PI * 2);
		cx.stroke();
		cx.globalAlpha = 1;
		const qr = Math.min(1, n.queue / (+document.getElementById('sQueue').value || 100));
		if (qr > 0) {
			cx.strokeStyle = col;
			cx.lineWidth = 3;
			cx.globalAlpha = .4 + qr * .6;
			cx.beginPath();
			cx.arc(n.x, n.y, r + 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * qr);
			cx.stroke();
			cx.globalAlpha = 1;
		}
		cx.fillStyle = '#fff';
		cx.font = (n.type === 'gateway' ? 'bold 10' : '9') + 'px Courier New';
		cx.textAlign = 'center';
		cx.textBaseline = 'middle';
		cx.fillText(n.label, n.x, n.y);
		cx.fillStyle = col;
		cx.font = '9px Courier New';
		cx.fillText(Math.round(n.load * 100) + '%', n.x, n.y + r + 10);
	});
	cx.textAlign = 'left';
	cx.textBaseline = 'alphabetic';
}

function drawChart() {
	const W = CC.offsetWidth || 600,
		H = 90;
	CC.width = W;
	CC.height = H;
	cc.clearRect(0, 0, W, H);
	cc.fillStyle = '#0d1119';
	cc.fillRect(0, 0, W, H);
	[25, 50, 75].forEach(y => {
		const cy = H - (y / 100) * (H - 18) - 9;
		cc.strokeStyle = '#1e2535';
		cc.lineWidth = 1;
		cc.beginPath();
		cc.moveTo(36, cy);
		cc.lineTo(W - 8, cy);
		cc.stroke();
		cc.fillStyle = '#2a3347';
		cc.font = '9px Courier New';
		cc.fillText(y + '%', 2, cy + 3);
	});
	const ln = (data, color) => {
		const step = (W - 44) / (HIS - 1);
		cc.beginPath();
		data.forEach((v, i) => {
			const x = 36 + i * step,
				y = H - (v / 100) * (H - 18) - 9;
			i === 0 ? cc.moveTo(x, y) : cc.lineTo(x, y);
		});
		cc.lineTo(36 + (HIS - 1) * step, H - 9);
		cc.lineTo(36, H - 9);
		cc.closePath();
		cc.fillStyle = color + '15';
		cc.fill();
		cc.beginPath();
		data.forEach((v, i) => {
			const x = 36 + i * step,
				y = H - (v / 100) * (H - 18) - 9;
			i === 0 ? cc.moveTo(x, y) : cc.lineTo(x, y);
		});
		cc.strokeStyle = color;
		cc.lineWidth = 1.5;
		cc.stroke();
	};
	ln(tputH, '#00e5ff');
	ln(lossH, '#ff3d71');
	cc.fillStyle = '#00e5ff';
	cc.fillRect(40, 5, 14, 2);
	cc.fillStyle = '#c8d3e8';
	cc.font = '9px Courier New';
	cc.fillText('Թողունակությւն', 58, 8);
	cc.fillStyle = '#ff3d71';
	cc.fillRect(140, 5, 14, 2);
	cc.fillStyle = '#c8d3e8';
	cc.fillText('Կորուստ', 158, 8);
}

function updStats(cg, ls, tp) {
	cg = cg || 0;
	ls = ls || 0;
	tp = tp !== undefined ? tp : 100;
	const c = document.getElementById('sC');
	c.textContent = cg;
	c.className = 'sv ' + (cg === 0 ? 'ok' : cg < 3 ? 'warn' : 'crit');
	const l = document.getElementById('sL');
	l.textContent = ls.toFixed(1);
	l.className = 'sv ' + (ls < 5 ? 'ok' : ls < 20 ? 'warn' : 'crit');
	const t = document.getElementById('sT');
	t.textContent = Math.round(tp) + '%';
	t.className = 'sv ' + (tp > 80 ? 'ok' : tp > 50 ? 'warn' : 'crit');
}

function updMetrics() {
	document.getElementById('mtrEl').innerHTML = links.slice(0, 6).map(l => {
		const col = sc(l.state),
			pct = Math.round(l.load * 100);
		return '<div class="mrow">' +
			'<span class="mn">' + (nodes[l.a] && nodes[l.a].label || '?') + ' &rarr; ' + (nodes[l.b] && nodes[l.b].label || '?') + '</span>' +
			'<div class="bw"><div class="bb"><div class="bf" style="width:' + pct + '%;background:' + col + '"></div></div>' +
			'<span class="bv" style="color:' + col + '">' + pct + '%</span></div>' +
			'<span style="font-size:9px;color:#4a5568">' + l.bw + 'M</span></div>';
	}).join('');
}

function autoLog(al, cg) {
	if (al === 'acoa') {
		const phs = nodes.map(n => n._acoa && n._acoa.ph).filter(Boolean);
		const mit = phs.filter(p => p === 'MITIGATE' || p === 'BALANCE').length;
		const pre = phs.filter(p => p === 'PREDICT').length;
		if (mit > 0) log('warn', '[acoa] Վերացում: ' + mit + ' հանգույց.');
		else if (pre > 0) log('info', '[acoa] Կանխարգելում: ' + pre + ' Հանգույց.');
		else if (tick % 75 === 0) log('ok', '[acoa] Կայուն. Պահված է: ' + acoaSaved + ' փթթ');
	} else {
		const nm = {
			aimd: 'AIMD',
			red: 'RED',
			codel: 'CoDel',
		};
		if (cg > 0) log('warn', '[' + nm[al] + '] Վերացվում է ' + cg + ' գերբեռվածություն...');
		else if (tick % 75 === 0) log('ok', 'Ցանցը կայուն է');
	}
}

NC.addEventListener('click', e => {
	const r = NC.getBoundingClientRect();
	const mx = (e.clientX - r.left) * (NC.width / r.width);
	const my = (e.clientY - r.top) * (NC.height / r.height);
	const h = nodes.find(n => Math.hypot(n.x - mx, n.y - my) < 26);
	if (h) {
		selNode = h.id;
		const qm = +document.getElementById('sQueue').value;
		document.getElementById('nodeInfo').innerHTML =
			'<div><span class="nk">Հանգույց: </span><span class="nv">' + h.label + '</span>' +
			'&nbsp;<span class="nk">Տեսակ: </span><span class="nv">' + h.type + '</span></div>' +
			'<div><span class="nk">Բեռվածություն: </span><span class="nv" style="color:' + sc(h.state) + '">' + Math.round(h.load * 100) + '%</span></div>' +
			'<div><span class="nk">Հերթ: </span><span class="nv">' + Math.round(h.queue) + '/' + qm + '</span></div>' +
			'<div><span class="nk">CongestionWindow: </span><span class="nv">' + Math.round(h.cwnd) + '</span>' +
			'&nbsp;<span class="nk">ssthresh: </span><span class="nv">' + Math.round(h.ssthresh) + '</span></div>';
		draw();
	}
});

let logs = [];

function log(t, m) {
	const now = new Date();
	const ts = String(now.getMinutes()).padStart(2, '0') + ':' + String(now.getSeconds()).padStart(2, '0');
	logs.unshift({
		ts,
		t,
		m
	});
	if (logs.length > 60) logs.pop();
	document.getElementById('logEl').innerHTML = logs.map(l =>
		'<div class="le"><span class="lt">' + l.ts + '</span><span class="lm-' + l.t + '">' + l.m + '</span></div>'
	).join('');
}

document.getElementById('sLoad').addEventListener('input', e => {
	document.getElementById('vL').textContent = e.target.value + '%';
});
document.getElementById('sQueue').addEventListener('input', e => {
document.getElementById('vQ').textContent = e.target.value;
});
document.getElementById('sRecov').addEventListener('input', e => {
document.getElementById('vR').textContent = e.target.value + '%';
});

document.getElementById('algoSel').addEventListener('change', e => {
	const bm = {
		aimd: '<span class="badge b-aimd">AIMD</span>',
		red: '<span class="badge b-red2">RED</span>',
		codel: '<span class="badge b-codel">CoDel</span>',
		acoa: '<span class="badge b-acoa"> acoa</span>'
	};
	document.getElementById('algoBadge').innerHTML = bm[e.target.value] || '';
	const isacoa = e.target.value === 'acoa';
	if (isacoa) {
		acoaSaved = 0;
		nodes.forEach(n => delete n._acoa);
		log('info', 'ACOA ակտիվացրած է');
	} else {
		const nm = {
			aimd: 'AIMD',
			red: 'RED',
			codel: 'CoDel',
		};
		log('info', 'Ալգորիթմ: ' + nm[e.target.value]);
	}
});

window.addEventListener('resize', () => {
	resizeCanvas();
	draw();
	CC.width = CC.offsetWidth;
	drawChart();
});

//init
setTimeout(() => {
newTopo();
log('ok', 'Սիմուլյատորը պատրաստ է');
log('info', 'Սեղմեք ՍԿԻԶԲ');
drawChart();
}, 50);