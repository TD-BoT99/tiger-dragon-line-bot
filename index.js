/**
 * เสือมังกร LINE Bot — ไฟล์เดียว (Cloudflare Worker + Supabase)
 * Secrets: LINE_CHANNEL_SECRET, LINE_CHANNEL_ACCESS_TOKEN,
 *          SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 *          ADMIN_LINE_USER_IDS, ALLOWED_GROUP_IDS (optional)
 */
import { createClient } from '@supabase/supabase-js';

const LIMITS = { TIGER: { min: 20, max: 15000 }, DRAGON: { min: 20, max: 15000 }, PAIR: { min: 10, max: 2000 }, TIE: { min: 10, max: 2000 } };
const RATES = { TIGER: 1, DRAGON: 1, PAIR: 10, TIE: 30 };
const ALIAS = { ส: 'TIGER', เสือ: 'TIGER', ม: 'DRAGON', มังกร: 'DRAGON', ค: 'PAIR', คู่: 'PAIR', เสมอ: 'TIE' };
const LABEL = { TIGER: 'เสือ', DRAGON: 'มังกร', PAIR: 'คู่', TIE: 'เสมอ' };

function db(env) {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
function admins(env) {
  return String(env.ADMIN_LINE_USER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
}
function groups(env) {
  return String(env.ALLOWED_GROUP_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
}
function money(n) {
  return Math.round(Number(n) || 0).toLocaleString('en-US');
}
function padId(id) {
  const n = Number(String(id || '').trim());
  return Number.isInteger(n) && n >= 1 && n <= 999 ? String(n).padStart(3, '0') : String(id || '').trim();
}
function norm(t) {
  return String(t || '').replace(/\u00A0/g, ' ').replace(/[：]/g, ':').replace(/[／]/g, '/').replace(/[，]/g, ',').trim();
}

async function verifySig(body, sig, secret) {
  if (!secret || !sig) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return btoa(String.fromCharCode(...new Uint8Array(mac))) === sig;
}

async function lineReply(token, replyToken, messages) {
  const res = await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ replyToken, messages }),
  });
  if (!res.ok) throw new Error('LINE_REPLY_' + res.status);
}

async function replyText(env, replyToken, text) {
  if (!replyToken) return;
  try {
    await lineReply(env.LINE_CHANNEL_ACCESS_TOKEN, replyToken, [{ type: 'text', text: String(text) }]);
  } catch (e) {
    console.error(e);
  }
}

async function replyFlex(env, replyToken, alt, contents) {
  if (!replyToken) return;
  try {
    await lineReply(env.LINE_CHANNEL_ACCESS_TOKEN, replyToken, [
      { type: 'flex', altText: alt, contents },
    ]);
  } catch {
    await replyText(env, replyToken, alt);
  }
}

function parseBets(text) {
  const out = [];
  const re = /^(เสมอ|เสือ|มังกร|คู่|ส|ม|ค)\/([0-9]+(?:\.[0-9]+)?)$/i;
  for (const tok of norm(text).split(/[\n|]+|\s+/).map((s) => s.trim()).filter(Boolean)) {
    const m = tok.match(re);
    if (!m) continue;
    const betType = ALIAS[m[1]] || ALIAS[m[1].toLowerCase()];
    const amount = Number(m[2]);
    if (betType && amount > 0) out.push({ betType, amount });
  }
  return out;
}

function parseAdmin(text) {
  const raw = norm(text);
  if (/^o$/i.test(raw)) return { type: 'O' };
  if (/^x$/i.test(raw)) return { type: 'X' };
  if (/^a$/i.test(raw)) return { type: 'A' };
  if (/^y$/i.test(raw)) return { type: 'Y' };
  const cc = raw.match(/^cc\s*(\d+)$/i);
  if (cc) return { type: 'CC', roundNo: Number(cc[1]) };
  const add = raw.match(/^เติม\s+([0-9]+)\s*\/\s*([0-9]+(?:\.[0-9]+)?)$/i);
  if (add) return { type: 'ADD', memberId: padId(add[1]), amount: Number(add[2]) };
  const del = raw.match(/^ลบ\s+([0-9]+)\s*\/\s*([0-9]+(?:\.[0-9]+)?)$/i);
  if (del) return { type: 'DEL', memberId: padId(del[1]), amount: Number(del[2]) };
  const res = raw.match(/^(\d{2,3})\s*,\s*(\d{2,3})$/);
  if (res) return { type: 'RESULT', tiger: res[1], dragon: res[2] };
  return { type: 'NONE' };
}

function resultType(tiger, dragon) {
  const t = Number(tiger), d = Number(dragon);
  const tr = t % 100 > 13 ? t % 10 : t % 100;
  const dr = d % 100 > 13 ? d % 10 : d % 100;
  const tv = tr === 1 ? 14 : tr || t;
  const dv = dr === 1 ? 14 : dr || d;
  if (tv === dv && Math.floor(t / 10) === Math.floor(d / 10)) return 'PAIR';
  if (tv === dv) return 'TIE';
  return tv > dv ? 'TIGER' : 'DRAGON';
}

async function getMember(supabase, lineUserId) {
  const { data } = await supabase.from('members').select('*').eq('line_user_id', lineUserId).maybeSingle();
  return data;
}
async function getMemberById(supabase, id) {
  const { data } = await supabase.from('members').select('*').eq('member_id', padId(id)).maybeSingle();
  return data;
}
async function changeCredit(supabase, memberId, delta) {
  const m = await getMemberById(supabase, memberId);
  if (!m) throw new Error('MEMBER_NOT_FOUND');
  const before = Number(m.credit);
  const after = before + Number(delta);
  if (after < 0) throw new Error('INSUFFICIENT_CREDIT');
  const { data, error } = await supabase.from('members').update({ credit: after }).eq('member_id', m.member_id).eq('credit', before).select('*').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('CREDIT_CONFLICT');
  return data;
}
async function openRound(supabase) {
  const { data: open } = await supabase.from('rounds').select('*').eq('status', 'OPEN').limit(1).maybeSingle();
  if (open) throw new Error('ROUND_ALREADY_OPEN');
  const { data: last } = await supabase.from('rounds').select('round_no').order('round_no', { ascending: false }).limit(1).maybeSingle();
  const no = last ? Number(last.round_no) + 1 : 1;
  const { data, error } = await supabase.from('rounds').insert({ round_no: no, status: 'OPEN', opened_at: new Date().toISOString() }).select('*').single();
  if (error) throw error;
  await supabase.from('system_state').update({ current_round_no: no, status: 'OPEN' }).eq('id', 1);
  return data;
}
async function closeRound(supabase) {
  const { data: open } = await supabase.from('rounds').select('*').eq('status', 'OPEN').limit(1).maybeSingle();
  if (!open) throw new Error('NO_OPEN_ROUND');
  const { data, error } = await supabase.from('rounds').update({ status: 'EDITING', closed_at: new Date().toISOString() }).eq('round_no', open.round_no).eq('status', 'OPEN').select('*').maybeSingle();
  if (error || !data) throw new Error('CLOSE_FAILED');
  await supabase.from('system_state').update({ status: 'EDITING' }).eq('id', 1);
  return data;
}
async function activeRound(supabase) {
  const { data } = await supabase.from('rounds').select('*').in('status', ['OPEN', 'EDITING']).order('round_no', { ascending: false }).limit(1).maybeSingle();
  return data;
}

function flexOpen(n) {
  return { type: 'bubble', size: 'mega', header: { type: 'box', layout: 'vertical', paddingAll: '16px', backgroundColor: '#111111', contents: [{ type: 'text', text: '🟢 เปิดรอบที่ #' + n, weight: 'bold', size: 'lg', color: '#E8D27A', align: 'center' }] }, body: { type: 'box', layout: 'vertical', paddingAll: '14px', backgroundColor: '#FFFFFF', contents: [{ type: 'text', text: 'เริ่มเดิมพันได้แล้ว', weight: 'bold', size: 'md', color: '#20B15A', align: 'center' }] } };
}
function flexClose(n) {
  return { type: 'bubble', size: 'mega', header: { type: 'box', layout: 'vertical', paddingAll: '16px', backgroundColor: '#111111', contents: [{ type: 'text', text: '🔴 ปิดรอบที่ #' + n, weight: 'bold', size: 'lg', color: '#E8D27A', align: 'center' }] }, body: { type: 'box', layout: 'vertical', paddingAll: '14px', backgroundColor: '#FFFFFF', contents: [{ type: 'text', text: 'ปิดรับเดิมพันแล้ว', weight: 'bold', size: 'md', color: '#E53935', align: 'center' }] } };
}
function flexMember(m, roundNo, bets, total) {
  const rows = [{ type: 'text', text: '[' + m.member_id + '] ' + (m.display_name || m.line_name || ''), weight: 'bold', size: 'sm', color: '#FFFFFF', wrap: true }, { type: 'text', text: '💰เครดิต: ' + money(m.credit), size: 'sm', color: '#E8D27A', weight: 'bold', margin: 'xs' }, { type: 'separator', margin: 'md', color: '#333333' }, { type: 'text', text: '[ ข้อมูลเดิมพันรอบที่ #' + roundNo + ' ]', size: 'xs', color: '#E8D27A', align: 'center', margin: 'sm' }];
  if (!bets.length) rows.push({ type: 'text', text: 'ยังไม่มีรายการเดิมพัน', size: 'sm', color: '#AAAAAA', align: 'center', margin: 'md' });
  else {
    for (const b of bets) {
      rows.push({ type: 'box', layout: 'horizontal', margin: 'sm', contents: [{ type: 'text', text: 'เดิมพัน : ' + (LABEL[b.bet_type] || b.bet_type), size: 'xs', color: '#FFFFFF', flex: 3 }, { type: 'text', text: money(b.amount) + ' ฿.', size: 'xs', color: '#E8D27A', align: 'end', flex: 2 }] });
    }
    rows.push({ type: 'separator', margin: 'md', color: '#333333' });
    rows.push({ type: 'box', layout: 'horizontal', contents: [{ type: 'text', text: 'ยอดเดิมพันรวม', size: 'xs', weight: 'bold', color: '#FFFFFF' }, { type: 'text', text: money(total) + ' ฿.', size: 'xs', weight: 'bold', color: '#E8D27A', align: 'end' }] });
  }
  return { type: 'bubble', size: 'kilo', body: { type: 'box', layout: 'vertical', paddingAll: '12px', backgroundColor: '#111111', contents: rows } };
}
function flexSummary(n, list) {
  const body = list.length ? list.map((x) => ({ type: 'text', text: '[' + x.id + '] ' + x.name + '  ' + x.bets, size: 'xs', color: '#111111', wrap: true, margin: 'sm' })) : [{ type: 'text', text: 'ยังไม่มีรายการเดิมพัน', size: 'sm', color: '#AAAAAA', align: 'center' }];
  return { type: 'bubble', size: 'mega', header: { type: 'box', layout: 'vertical', paddingAll: '14px', backgroundColor: '#111111', contents: [{ type: 'text', text: 'รายการเดิมพัน รอบที่ #' + n, weight: 'bold', size: 'md', color: '#E8D27A', align: 'center' }] }, body: { type: 'box', layout: 'vertical', paddingAll: '12px', backgroundColor: '#FFFFFF', contents: body } };
}
function flexSettle(n, type, list) {
  const body = [{ type: 'text', text: 'ผล: ' + (LABEL[type] || type), weight: 'bold', align: 'center', size: 'sm' }];
  for (const x of list) {
    const p = Number(x.profit);
    body.push({ type: 'box', layout: 'horizontal', margin: 'sm', contents: [{ type: 'text', text: '[' + x.id + '] ' + x.name, size: 'xs', flex: 3, wrap: true }, { type: 'text', text: (p >= 0 ? '+' : '') + money(p), size: 'xs', color: p >= 0 ? '#20B15A' : '#E53935', flex: 2, align: 'end' }, { type: 'text', text: money(x.after), size: 'xs', flex: 2, align: 'end' }] });
  }
  return { type: 'bubble', size: 'mega', header: { type: 'box', layout: 'vertical', paddingAll: '14px', backgroundColor: '#111111', contents: [{ type: 'text', text: 'สรุปผลเดิมพัน รอบที่ #' + n, weight: 'bold', size: 'md', color: '#E8D27A', align: 'center' }] }, body: { type: 'box', layout: 'vertical', paddingAll: '12px', backgroundColor: '#FFFFFF', contents: body } };
}

function errMsg(e) {
  const m = String(e && e.message ? e.message : e);
  if (m.includes('INSUFFICIENT')) return '❌ เครดิตไม่พอ';
  if (m.includes('NO_OPEN')) return '❌ ยังไม่เปิดรับเดิมพัน';
  if (m.includes('TIGER_DRAGON')) return '❌ แทงเสือกับมังกรพร้อมกันไม่ได้';
  if (m.includes('MEMBER_NOT')) return '❌ ไม่พบสมาชิก';
  if (m.includes('ALREADY_OPEN')) return '❌ มีรอบเปิดอยู่แล้ว';
  if (m.includes('BELOW_MIN')) return '❌ ต่ำกว่าขั้นต่ำ';
  if (m.includes('ABOVE_MAX')) return '❌ เกินวงเงินสูงสุด';
  return '❌ ' + m;
}

async function placeBet(supabase, lineUserId, incs) {
  const member = await getMember(supabase, lineUserId);
  if (!member) throw new Error('MEMBER_NOT_FOUND');
  const { data: round } = await supabase.from('rounds').select('*').eq('status', 'OPEN').limit(1).maybeSingle();
  if (!round) throw new Error('NO_OPEN_ROUND');
  const add = { TIGER: 0, DRAGON: 0, PAIR: 0, TIE: 0 };
  for (const i of incs) add[i.betType] = (add[i.betType] || 0) + i.amount;
  if (add.TIGER && add.DRAGON) throw new Error('TIGER_DRAGON_CONFLICT');
  const { data: existing } = await supabase.from('bets').select('*').eq('round_no', round.round_no).eq('member_id', member.member_id).eq('status', 'ACTIVE');
  const cur = { TIGER: 0, DRAGON: 0, PAIR: 0, TIE: 0 };
  for (const b of existing || []) cur[b.bet_type] += Number(b.amount);
  if (cur.TIGER && add.DRAGON) throw new Error('TIGER_DRAGON_CONFLICT');
  if (cur.DRAGON && add.TIGER) throw new Error('TIGER_DRAGON_CONFLICT');
  let total = 0;
  for (const t of Object.keys(add)) {
    if (!add[t]) continue;
    if (add[t] < LIMITS[t].min) throw new Error('BET_BELOW_MIN');
    if (cur[t] + add[t] > LIMITS[t].max) throw new Error('BET_ABOVE_MAX');
    total += add[t];
  }
  if (total <= 0) throw new Error('EMPTY_BET');
  if (Number(member.credit) < total) throw new Error('INSUFFICIENT_CREDIT');
  const updated = await changeCredit(supabase, member.member_id, -total);
  for (const t of Object.keys(add)) {
    if (!add[t]) continue;
    const old = (existing || []).find((b) => b.bet_type === t);
    if (old) {
      await supabase.from('bets').update({ amount: Number(old.amount) + add[t] }).eq('id', old.id);
    } else {
      await supabase.from('bets').insert({ round_no: round.round_no, member_id: member.member_id, bet_type: t, amount: add[t], status: 'ACTIVE' });
    }
  }
  const { data: bets } = await supabase.from('bets').select('*').eq('round_no', round.round_no).eq('member_id', member.member_id).eq('status', 'ACTIVE');
  const betTotal = (bets || []).reduce((s, b) => s + Number(b.amount), 0);
  return { member: updated, roundNo: round.round_no, bets: bets || [], total: betTotal };
}

async function settle(supabase, roundNo) {
  const { data: round } = await supabase.from('rounds').select('*').eq('round_no', roundNo).maybeSingle();
  if (!round || round.status !== 'EDITING') throw new Error('ROUND_NOT_EDITING');
  if (!round.result_type) throw new Error('NO_RESULT');
  const { data: exists } = await supabase.from('settlement_logs').select('id').eq('round_no', roundNo).in('status', ['PAID', 'LOST']).limit(1);
  if (exists && exists.length) throw new Error('ALREADY_SETTLED');
  const { data: bets } = await supabase.from('bets').select('*').eq('round_no', roundNo).eq('status', 'ACTIVE');
  const by = {};
  for (const b of bets || []) {
    if (!by[b.member_id]) by[b.member_id] = { rows: [], pay: 0, lost: 0, winStake: 0 };
    const won = b.bet_type === round.result_type;
    const rate = RATES[b.bet_type] || 0;
    const amt = Number(b.amount);
    const payout = won ? amt * (1 + rate) : 0;
    by[b.member_id].rows.push({ type: b.bet_type, amt, rate, payout, profit: won ? amt * rate : -amt, status: won ? 'PAID' : 'LOST' });
    if (won) {
      by[b.member_id].pay += payout;
      by[b.member_id].winStake += amt;
    } else by[b.member_id].lost += amt;
  }
  const list = [];
  for (const mid of Object.keys(by)) {
    const g = by[mid];
    const m = await getMemberById(supabase, mid);
    const before = Number(m.credit);
    let after = before;
    if (g.pay > 0) {
      const u = await changeCredit(supabase, mid, g.pay);
      after = Number(u.credit);
    }
    const sid = 'S' + roundNo + '_' + mid + '_' + Date.now();
    for (const r of g.rows) {
      await supabase.from('settlement_logs').insert({
        settlement_id: sid, round_no: roundNo, member_id: mid, result: round.result, bet_type: r.type,
        bet_amount: r.amt, payout_rate: r.rate, payout: r.payout, profit: r.profit, status: r.status,
        credit_before: before, credit_after: after,
      });
    }
    list.push({ id: mid, name: m.display_name || m.line_name || 'สมาชิก', profit: g.pay > 0 ? g.pay - g.winStake : -g.lost, after });
  }
  await supabase.from('rounds').update({ status: 'SETTLED', settled_at: new Date().toISOString() }).eq('round_no', roundNo);
  await supabase.from('system_state').update({ status: 'SETTLED' }).eq('id', 1);
  return { roundNo, resultType: round.result_type, list };
}

async function handle(env, event) {
  const supabase = db(env);
  const replyToken = event.replyToken;
  const userId = event.source && event.source.userId;
  const groupId = event.source && event.source.groupId;
  const text = event.message && event.message.text;
  const gs = groups(env);
  if (event.source && event.source.type === 'group' && gs.length && !gs.includes(groupId)) return;
  const isAdmin = admins(env).includes(userId);

  try {
    if (isAdmin) {
      const c = parseAdmin(text);
      if (c.type === 'O') {
        const r = await openRound(supabase);
        return replyFlex(env, replyToken, 'เปิดรอบ #' + r.round_no, flexOpen(r.round_no));
      }
      if (c.type === 'X') {
        const r = await closeRound(supabase);
        return replyFlex(env, replyToken, 'ปิดรอบ #' + r.round_no, flexClose(r.round_no));
      }
      if (c.type === 'A') {
        const r = await activeRound(supabase);
        if (!r) return replyText(env, replyToken, '❌ ไม่มีรอบ');
        const { data: bets } = await supabase.from('bets').select('*').eq('round_no', r.round_no).eq('status', 'ACTIVE');
        const map = {};
        for (const b of bets || []) {
          if (!map[b.member_id]) {
            const m = await getMemberById(supabase, b.member_id);
            map[b.member_id] = { id: b.member_id, name: (m && (m.display_name || m.line_name)) || 'สมาชิก', parts: [] };
          }
          map[b.member_id].parts.push((LABEL[b.bet_type] || b.bet_type) + '=' + Number(b.amount));
        }
        const list = Object.values(map).map((x) => ({ id: x.id, name: x.name, bets: 'แทง ' + x.parts.join(' | ') }));
        return replyFlex(env, replyToken, 'รายการเดิมพัน', flexSummary(r.round_no, list));
      }
      if (c.type === 'RESULT') {
        const r = await activeRound(supabase);
        if (!r || r.status !== 'EDITING') throw new Error('ROUND_NOT_EDITING');
        const rt = resultType(c.tiger, c.dragon);
        const result = c.tiger + ',' + c.dragon;
        await supabase.from('rounds').update({ result, result_type: rt }).eq('round_no', r.round_no);
        return replyText(env, replyToken, 'ผลรอบ #' + r.round_no + ': ' + result + ' → ' + (LABEL[rt] || rt) + '\nพิม Y เพื่อสรุปผล');
      }
      if (c.type === 'Y') {
        const r = await activeRound(supabase);
        if (!r) throw new Error('NO_OPEN_ROUND');
        const s = await settle(supabase, r.round_no);
        return replyFlex(env, replyToken, 'สรุปผล #' + s.roundNo, flexSettle(s.roundNo, s.resultType, s.list));
      }
      if (c.type === 'CC') {
        const { data: open } = await supabase.from('rounds').select('round_no').eq('status', 'OPEN').limit(1).maybeSingle();
        if (open) throw new Error('ROLLBACK_BLOCKED_OPEN');
        const { data: logs } = await supabase.from('settlement_logs').select('*').eq('round_no', c.roundNo).in('status', ['PAID', 'LOST']);
        if (!logs || !logs.length) throw new Error('NO_SETTLEMENT');
        const pay = {}, lost = {};
        for (const row of logs) {
          if (row.status === 'PAID') pay[row.member_id] = (pay[row.member_id] || 0) + Number(row.payout);
          if (row.status === 'LOST') lost[row.member_id] = (lost[row.member_id] || 0) + Number(row.bet_amount);
        }
        for (const id of Object.keys(pay)) if (pay[id]) await changeCredit(supabase, id, -pay[id]);
        for (const id of Object.keys(lost)) if (lost[id]) await changeCredit(supabase, id, lost[id]);
        await supabase.from('settlement_logs').update({ status: 'CANCELLED' }).eq('round_no', c.roundNo).in('status', ['PAID', 'LOST']);
        await supabase.from('rounds').update({ status: 'EDITING', settled_at: null, result: null, result_type: null }).eq('round_no', c.roundNo);
        return replyText(env, replyToken, '↩️ Rollback รอบ #' + c.roundNo + ' แล้ว\nใส่ผลใหม่แล้วพิม Y');
      }
      if (c.type === 'ADD') {
        const u = await changeCredit(supabase, c.memberId, c.amount);
        return replyText(env, replyToken, '✅ เติม ' + c.memberId + ' +' + c.amount + '\nคงเหลือ ' + u.credit);
      }
      if (c.type === 'DEL') {
        const u = await changeCredit(supabase, c.memberId, -c.amount);
        return replyText(env, replyToken, '✅ ลบ ' + c.memberId + ' -' + c.amount + '\nคงเหลือ ' + u.credit);
      }
    }

    const raw = norm(text);
    if (/^ช$/u.test(raw)) {
      const m = await getMember(supabase, userId);
      if (!m) throw new Error('MEMBER_NOT_FOUND');
      const r = await activeRound(supabase);
      let bets = [], total = 0, no = '-';
      if (r) {
        no = r.round_no;
        const { data } = await supabase.from('bets').select('*').eq('round_no', r.round_no).eq('member_id', m.member_id).eq('status', 'ACTIVE');
        bets = data || [];
        total = bets.reduce((s, b) => s + Number(b.amount), 0);
      }
      return replyFlex(env, replyToken, 'ข้อมูลสมาชิก', flexMember(m, no, bets, total));
    }
    if (/^ย$/u.test(raw)) {
      const m = await getMember(supabase, userId);
      if (!m) throw new Error('MEMBER_NOT_FOUND');
      const { data: round } = await supabase.from('rounds').select('*').eq('status', 'OPEN').limit(1).maybeSingle();
      if (!round) throw new Error('NO_OPEN_ROUND');
      const { data: bets } = await supabase.from('bets').select('*').eq('round_no', round.round_no).eq('member_id', m.member_id).eq('status', 'ACTIVE');
      if (!bets || !bets.length) throw new Error('NO_BETS');
      const refund = bets.reduce((s, b) => s + Number(b.amount), 0);
      await supabase.from('bets').update({ status: 'CANCELLED' }).eq('round_no', round.round_no).eq('member_id', m.member_id).eq('status', 'ACTIVE');
      const u = await changeCredit(supabase, m.member_id, refund);
      return replyText(env, replyToken, '✅ ยกเลิกแล้ว คืน ' + refund + '\nเครดิต ' + u.credit);
    }
    const incs = parseBets(text);
    if (incs.length) {
      const r = await placeBet(supabase, userId, incs);
      return replyFlex(env, replyToken, 'รับเดิมพันแล้ว', flexMember(r.member, r.roundNo, r.bets, r.total));
    }
  } catch (e) {
    console.error(e);
    await replyText(env, replyToken, errMsg(e));
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'GET') return new Response('Tiger Dragon OK');
    if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
    const body = await request.text();
    const sig = request.headers.get('x-line-signature') || '';
    if (!(await verifySig(body, sig, env.LINE_CHANNEL_SECRET))) return new Response('Unauthorized', { status: 401 });
    let payload;
    try {
      payload = JSON.parse(body);
    } catch {
      return new Response('Bad JSON', { status: 400 });
    }
    const events = payload.events || [];
    await Promise.all(
      events.map(async (ev) => {
        if (ev.type === 'message' && ev.message && ev.message.type === 'text') {
          await handle(env, ev);
        }
      })
    );
    return new Response('OK');
  },
};
