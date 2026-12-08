// handbook-render.js — VBIS transformation-handbook renderer.
// Screen view unchanged; on Print it generates a cover page + section line icons (not emojis),
// and force-expands collapsible sections so the printed copy is complete.
// renderVbisHandbook(hb, opts) and renderVbisHandbookProgressive(hb, opts) -> HTML string.
(function () {
  function esc(s) { return s == null ? "" : String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  // Strip the AI "slop" tell: em-dash -> comma, en-dash (ranges) -> hyphen. Applied to the full output.
  function noDash(s) { return s.replace(/\s*—\s*/g, ", ").replace(/\s*&mdash;\s*/g, ", ").replace(/–/g, "-").replace(/&ndash;/g, "-"); }
  function arr(a) { return Array.isArray(a) ? a : []; }
  function bullets(a) { return arr(a).map(function (x) { return '<li class="flex gap-2"><span class="text-[#0a6cf5] mt-[2px]">›</span><span>' + esc(x) + "</span></li>"; }).join(""); }

  // Some active plans store workout (and occasionally projections) as a JSON string.
  // Parse once, only when the text is a JSON object or array. Never eval.
  var JSON_PARSE_MAX = 1500000;
  function parseJsonValue(v) {
    if (typeof v !== "string") return null;
    var s = v.trim();
    if (!s || s.length > JSON_PARSE_MAX) return null;
    var c = s.charAt(0);
    if (c !== "{" && c !== "[") return null;
    try { return JSON.parse(s); } catch (e) { return null; }
  }
  function plainObject(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function workoutOf(hb) {
    var w = hb && hb.workout;
    if (plainObject(w)) return w;
    var parsed = parseJsonValue(w);
    if (!plainObject(parsed)) return null;
    if (!Array.isArray(parsed.phases) && typeof parsed.program_type !== "string") return null;
    return parsed;
  }
  function phasesOf(w) {
    if (!plainObject(w)) return [];
    var raw = Array.isArray(w.phases) ? w.phases : parseJsonValue(w.phases);
    if (!Array.isArray(raw)) return [];
    return raw.filter(plainObject);
  }
  function projectionList(hb) {
    var ps = hb && hb.timeline_projections;
    if (!Array.isArray(ps)) ps = parseJsonValue(ps);
    if (!Array.isArray(ps)) return [];
    return ps.filter(plainObject);
  }
  function normalizeHandbook(hb) {
    var src = plainObject(hb) ? hb : {};
    var out = {};
    for (var k in src) if (Object.prototype.hasOwnProperty.call(src, k)) out[k] = src[k];
    var w = workoutOf(src);
    if (w) out.workout = w;
    if (typeof src.timeline_projections === "string") {
      var ps = projectionList(src);
      if (ps.length) out.timeline_projections = ps;
    }
    return out;
  }
  function normLine(s) { return String(s == null ? "" : s).toLowerCase().replace(/\s+/g, " ").trim(); }
  function ingredientLines(m) {
    var ing = m && m.ingredients;
    if (Array.isArray(ing)) return ing.map(normLine).filter(Boolean);
    if (ing == null || ing === "") return [];
    return String(ing).split(/[;\n]/).map(normLine).filter(Boolean);
  }
  // priceHandbookNutrition rewrites ingredients, then copies that list into meal.serving.
  // Printing both shows every ingredient twice. A real serving ("1 bowl") still prints.
  function servingDuplicatesIngredients(m) {
    var serving = m && m.serving;
    if (serving == null || String(serving).trim() === "") return false;
    var lines = ingredientLines(m);
    if (!lines.length) return false;
    var sv = normLine(serving);
    if (sv === normLine(lines.join(", ")) || sv === normLine(lines.join("; "))) return true;
    var parts = String(serving).split(/;/).map(normLine).filter(Boolean);
    if (parts.length === 1 && lines.length > 1) parts = String(serving).split(/[,;]/).map(normLine).filter(Boolean);
    if (parts.length !== lines.length) return false;
    var used = {};
    for (var i = 0; i < parts.length; i++) {
      var found = false;
      for (var j = 0; j < lines.length; j++) {
        if (!used[j] && lines[j] === parts[i]) { used[j] = true; found = true; break; }
      }
      if (!found) return false;
    }
    return true;
  }
  function ingredientText(m) {
    var ing = m && m.ingredients;
    if (Array.isArray(ing)) return ing.join(", ");
    return ing == null ? "" : String(ing);
  }
  function isPatient(opts) { return !!(opts && opts.audience === "patient"); }
  function isVbisHandbook(hb) {
    if (!plainObject(hb)) return false;
    var n = hb.nutrition;
    if (plainObject(n) && (n.daily_targets || n.week_one_meal_plan || n.portion_flags || n.unpriced_foods || n.allergen_hits)) return true;
    if (hb.timeline_projections != null && hb.timeline_projections !== "") return true;
    if (typeof hb.executive_summary === "string" && hb.executive_summary.trim()) return true;
    if (arr(hb.interpretations).length || plainObject(hb.ai_analysis) || plainObject(hb.why_we_chose_this_plan)) return true;
    if (workoutOf(hb) || arr(hb.habits).length) return true;
    return false;
  }
  // Same hold rules as convex handbookIsHeld: unpriced foods, allergen hits, or a day
  // outside the approved calorie (8%) and protein (12 g) band, including a missing snack.
  function handbookIsHeld(hb, opts) {
    opts = opts || {};
    if (opts.held === true || opts.portion_hold === true || opts.status === "held") return true;
    if (!plainObject(hb)) return false;
    if (hb.held === true || hb.portion_hold === true || hb.release_status === "held" || hb.status === "held") return true;
    var n = hb.nutrition;
    if (!plainObject(n)) return false;
    if (arr(n.unpriced_foods).length > 0) return true;
    if (arr(n.allergen_hits).length > 0) return true;
    var dt = n.daily_targets || {};
    var calories = num(dt.calories), protein = num(dt.protein_g);
    var days = arr(n.week_one_meal_plan);
    if (!(calories > 0) || !(protein > 0)) return arr(n.portion_flags).length > 0;
    for (var i = 0; i < days.length; i++) {
      if (dayOff(portionOf(days[i]), calories, protein)) return true;
    }
    return false;
  }
  function planReview(hb, opts) {
    opts = opts || {};
    hb = normalizeHandbook(hb);
    var status = opts.status || (typeof hb.status === "string" ? hb.status : "") || "";
    var held = handbookIsHeld(hb, opts);
    var live = status === "generating" || status === "partial";
    var applies = isVbisHandbook(hb) || live || held;
    var missing = [];
    if (!projectionList(hb).length) missing.push("Progress projections");
    var n = hb.nutrition;
    if (!plainObject(n) || !arr(n.week_one_meal_plan).length) missing.push("Week 1 meal plan");
    var w = workoutOf(hb);
    if (!w || !phasesOf(w).length) missing.push("Workout program");
    var ready = applies ? (!held && !live && missing.length === 0) : !held;
    return { applies: applies, ready: !!ready, held: !!held, missing: applies ? missing : [], status: status, live: live };
  }
  var PATIENT_PENDING = "Your Personal Transformation Plan is not ready yet. Your care team is still finishing it, and it will show here when it is ready to follow.";
  function missingRequired(eyebrow, title, ic) {
    return card(head(eyebrow, title, ic) +
      '<div class="hb-missing rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-950">This required section is missing, so the plan is not ready to hand out.</div>');
  }
  function patientPendingHtml() {
    return '<div class="hb-root hb-patient-pending space-y-5">' + card(
      head("Personal Transformation Plan", "Not ready yet", "sparkle") +
      '<p class="text-sm text-[#4b5563] leading-relaxed">' + esc(PATIENT_PENDING) + "</p>"
    ) + "</div>";
  }
  function withReview(hb, opts) {
    opts = opts || {};
    var review = planReview(hb, opts);
    opts.showMissing = !isPatient(opts) && review.applies;
    opts._review = review;
    return opts;
  }
  function rootShell(opts) {
    var review = (opts && opts._review) || { applies: false, ready: true };
    var notReady = !!(review.applies && !review.ready);
    var block = notReady ? '<div class="hb-print-block rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">This plan is not ready to print.</div>' : "";
    return { className: "hb-root space-y-5" + (notReady ? " hb-not-ready" : ""), block: block };
  }
  function para(s) { return esc(s).replace(/\n+/g, "</p><p class=\"mt-2\">"); }

  // ── Line icons (Lucide-style, brand blue) — NOT emojis ──
  var ICONS = {
    sparkle: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>',
    activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    brain: '<path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24 2.5 2.5 0 0 1 1.98-3A2.5 2.5 0 0 1 9.5 2Z"/><path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24 2.5 2.5 0 0 0-1.98-3A2.5 2.5 0 0 0 14.5 2Z"/>',
    target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    apple: '<path d="M12 7c-1.5-3-5.5-3-7 0-1.3 2.6 0 7 2.5 9.5 1.2 1.2 2.4 1.5 3.5 1.5s2.3-.3 3.5-1.5C19 14 20.3 9.6 19 7c-1.5-3-5.5-3-7 0Z"/><path d="M12 7V4a2 2 0 0 1 2-2"/>',
    dumbbell: '<path d="m6.5 6.5 11 11"/><path d="m21 21-1-1"/><path d="m3 3 1 1"/><path d="m18 22 4-4"/><path d="m2 6 4-4"/><path d="m3 10 7-7"/><path d="m14 21 7-7"/>',
    calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/>',
    trending: '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
    scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" x2="17" y1="12" y2="12"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    stethoscope: '<path d="M4 2v6a6 6 0 0 0 12 0V2"/><path d="M8 15v1a6 6 0 0 0 12 0v-4"/><circle cx="20" cy="10" r="2"/>',
    heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
    building: '<rect width="16" height="20" x="4" y="2" rx="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    pen: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>'
  };
  function icon(name, cls) {
    if (!name || !ICONS[name]) return "";
    return '<svg class="' + (cls || "w-[18px] h-[18px]") + ' shrink-0 text-[#0a6cf5]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + ICONS[name] + "</svg>";
  }

  var card = function (inner) { return '<section class="hb-card rounded-2xl border border-[#e6e9ee] bg-white p-6 shadow-[0_1px_2px_rgba(16,32,29,.04)]">' + inner + "</section>"; };
  var head = function (eyebrow, title, ic) {
    return (eyebrow ? '<p class="text-[11px] uppercase tracking-[0.2em] text-[#0a6cf5] font-semibold mb-1">' + esc(eyebrow) + "</p>" : "") +
      '<h2 class="font-display text-xl font-semibold text-[#16201d] border-b border-[#eef0f4] pb-2 mb-4 flex items-center gap-2">' + (ic ? icon(ic) : "") + "<span>" + esc(title) + "</span></h2>";
  };
  var sub = function (t, ic) { return '<h3 class="hb-sub font-display text-base font-semibold text-[#16201d] mt-4 mb-1 flex items-center gap-2">' + (ic ? icon(ic, "w-4 h-4") : "") + "<span>" + esc(t) + "</span></h3>"; };
  function statusDot(s) { var c = s === "positive" ? "#10b981" : s === "watch" ? "#f59e0b" : s === "priority" ? "#ef4444" : "#9aa0ab"; return '<span class="inline-block w-2.5 h-2.5 rounded-full shrink-0" style="background:' + c + '"></span>'; }

  // ── Data-viz helpers ── inline SVG only (renders on screen AND print, no libraries).
  // Every chart is guarded: returns "" when the data isn't there yet (handbook streams in),
  // so partial/generating handbooks never break. Purely additive to the existing sections.
  function num(v){ if(v==null) return 0; var m=String(v).replace(/[^0-9.\-]/g,""); var n=parseFloat(m); return isFinite(n)?n:0; }
  var CADJ='style="-webkit-print-color-adjust:exact;print-color-adjust:exact"';
  function vizBox(label, inner){ return '<div class="rounded-xl bg-[#f7f8fa] border border-[#eef0f4] p-4">' + (label ? '<div class="text-[11px] uppercase tracking-wide text-[#0a6cf5] font-semibold mb-2">' + esc(label) + '</div>' : "") + inner + "</div>"; }

  // Donut: daily macro calorie split (protein 4, carbs 4, fat 9 kcal/g).
  function macroDonut(dt) {
    dt = dt || {};
    var p = num(dt.protein_g), c = num(dt.carbs_g), f = num(dt.fat_g);
    var pC = p * 4, cC = c * 4, fC = f * 9, tot = pC + cC + fC;
    if (tot <= 0) return "";
    var segs = [["Protein", pC, p, "#0a6cf5"], ["Carbs", cC, c, "#f59e0b"], ["Fat", fC, f, "#8b5cf6"]];
    var R = 54, CIRC = 2 * Math.PI * R, off = 0;
    var ring = segs.map(function (s) {
      var len = s[1] / tot * CIRC;
      var el = '<circle cx="70" cy="70" r="' + R + '" fill="none" stroke="' + s[3] + '" stroke-width="22" stroke-dasharray="' + len.toFixed(2) + " " + (CIRC - len).toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '" transform="rotate(-90 70 70)"/>';
      off += len; return el;
    }).join("");
    var kcal = num(dt.calories) || Math.round(tot);
    var legend = segs.map(function (s) {
      var pct = Math.round(s[1] / tot * 100);
      return '<div class="flex items-center gap-2 text-sm py-0.5"><span class="inline-block w-3 h-3 rounded-sm shrink-0" style="background:' + s[3] + '"></span><span class="font-semibold text-[#16201d]">' + s[0] + '</span><span class="ml-auto tabular-nums text-[#6b7280]">' + Math.round(s[2]) + 'g</span><span class="tabular-nums text-[#9aa0ab] w-9 text-right">' + pct + "%</span></div>";
    }).join("");
    return vizBox("Daily macro balance",
      '<div class="flex items-center gap-4"><svg width="140" height="140" viewBox="0 0 140 140" class="shrink-0" ' + CADJ + ">" + ring +
        '<text x="70" y="66" text-anchor="middle" style="font-size:24px;font-weight:600;fill:#16201d;font-family:Inter,system-ui,sans-serif">' + kcal + "</text>" +
        '<text x="70" y="85" text-anchor="middle" style="font-size:9px;fill:#9aa0ab;letter-spacing:.12em;font-family:Inter,system-ui,sans-serif">KCAL / DAY</text></svg>' +
        '<div class="flex-1 min-w-0">' + legend + "</div></div>");
  }

  // Bars: daily calories across week 1, with a dashed daily-target reference line.
  // Day calories and protein are the four meals added up, including the snack.
  // The printed day total is that sum. A day more than 8% off the calorie target,
  // or more than 12 g off the protein target, is outside the approved range.
  function portionOf(d) {
    var slots = [d && d.breakfast, d && d.lunch, d && d.dinner, d && d.snack];
    var kcal = 0, pro = 0, any = false;
    for (var i = 0; i < slots.length; i++) {
      var m = slots[i];
      if (!m) continue;
      var k = num(m.calories), p = num(m.protein_g);
      if (k || p || m.name) any = true;
      kcal += k; pro += p;
    }
    var snack = d && d.snack && (d.snack.name || num(d.snack.calories) > 0);
    return { kcal: Math.round(kcal), pro: Math.round(pro), any: any, snack: !!snack };
  }
  function dayOff(sum, targetCal, targetPro) {
    if (!sum.any) return false;
    var calOff = targetCal > 0 && (sum.kcal < Math.round(targetCal * 0.92) || sum.kcal > Math.round(targetCal * 1.08));
    var proOff = targetPro > 0 && Math.abs(sum.pro - targetPro) > 12;
    return calOff || proOff || !sum.snack;
  }

  function weeklyCalsChart(n) {
    var days = arr(n.week_one_meal_plan); if (days.length < 2) return "";
    var vals = days.map(function (d, i) {
      var sum = portionOf(d);
      return sum.any ? sum.kcal : num(days[i].daily_total_calories);
    });
    if (!vals.some(function (v) { return v > 0; })) return "";
    var dt = n.daily_targets || {}, target = num(dt.calories);
    var maxV = Math.max.apply(null, vals.concat([target])); if (maxV <= 0) return "";
    var W = 360, H = 150, padX = 8, padT = 16, padB = 22, n7 = vals.length, plotH = H - padT - padB, plotW = W - padX * 2;
    var slot = plotW / n7, bw = Math.min(34, slot * 0.6);
    var bars = vals.map(function (v, i) {
      var h = v > 0 ? Math.max(2, v / maxV * plotH) : 0, x = padX + i * slot + (slot - bw) / 2, y = padT + plotH - h;
      var raw = String(days[i].day || ("D" + (i + 1)));
      var lbl = /^day\s*\d/i.test(raw) ? raw.replace(/^day\s*/i, "D") : raw.slice(0, 3);
      return '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="3" fill="#0a6cf5" opacity="0.88"/>' +
        '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (y - 4).toFixed(1) + '" text-anchor="middle" style="font-size:9px;fill:#6b7280;font-family:Inter,system-ui,sans-serif">' + (v ? Math.round(v) : "") + "</text>" +
        '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (H - 7) + '" text-anchor="middle" style="font-size:9px;fill:#9aa0ab;font-family:Inter,system-ui,sans-serif">' + esc(lbl) + "</text>";
    }).join("");
    var tgtLine = "";
    if (target > 0) {
      var ty = padT + plotH - (target / maxV * plotH);
      tgtLine = '<line x1="' + padX + '" y1="' + ty.toFixed(1) + '" x2="' + (W - padX) + '" y2="' + ty.toFixed(1) + '" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="4 3"/>';
    }
    var caption = target > 0 ? '<div class="flex items-center gap-1.5 text-xs text-[#6b7280] mt-1.5"><span class="inline-block w-4 border-t-2 border-dashed" style="border-color:#f59e0b"></span>Daily target: ' + Math.round(target) + ' kcal</div>' : "";
    return vizBox("Calories across week 1",
      '<svg width="100%" viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="xMidYMid meet" ' + CADJ + ">" + bars + tgtLine + "</svg>" + caption);
  }

  // The nutrition "dashboard" row: macro donut + weekly bars, side by side (stacks in print).
  function nutritionViz(n, dt) {
    var parts = [macroDonut(dt), weeklyCalsChart(n)].filter(Boolean);
    if (!parts.length) return "";
    return '<div class="grid md:grid-cols-2 gap-4 mb-4">' + parts.join("") + "</div>";
  }

  // Line chart: projected weight (primary) + body fat % (secondary) over the program.
  function projectionChart(ps) {
    var pts = arr(ps).map(function (p) { return { day: num(p.day), w: num(p.projected_weight_lb), bf: num(p.projected_body_fat_pct) }; })
      .filter(function (p) { return p.w > 0; }).sort(function (a, b) { return a.day - b.day; });
    if (pts.length < 2) return "";
    var W = 640, H = 250, L = 46, Rp = 46, T = 20, B = 34, plotW = W - L - Rp, plotH = H - T - B;
    var days = pts.map(function (p) { return p.day; }), ws = pts.map(function (p) { return p.w; });
    var bfs = pts.filter(function (p) { return p.bf > 0; }).map(function (p) { return p.bf; });
    var hasBf = bfs.length === pts.length && bfs.length > 0;
    var dMin = Math.min.apply(null, days), dMax = Math.max.apply(null, days);
    var wMin = Math.min.apply(null, ws), wMax = Math.max.apply(null, ws);
    var wPad = (wMax - wMin) * 0.18 || 4, wLo = wMin - wPad, wHi = wMax + wPad;
    var bfLo = 0, bfHi = 1;
    if (hasBf) { var bMin = Math.min.apply(null, bfs), bMax = Math.max.apply(null, bfs), bPad = (bMax - bMin) * 0.25 || 2; bfLo = bMin - bPad; bfHi = bMax + bPad; }
    var X = function (d) { return L + (dMax === dMin ? 0 : (d - dMin) / (dMax - dMin)) * plotW; };
    var Yw = function (w) { return T + (1 - (w - wLo) / (wHi - wLo)) * plotH; };
    var Ybf = function (b) { return T + (1 - (b - bfLo) / (bfHi - bfLo)) * plotH; };
    var grid = "", lblY = "";
    for (var g = 0; g <= 3; g++) {
      var gy = T + g / 3 * plotH, wv = wHi - (g / 3) * (wHi - wLo);
      grid += '<line x1="' + L + '" y1="' + gy.toFixed(1) + '" x2="' + (W - Rp) + '" y2="' + gy.toFixed(1) + '" stroke="#eef0f4" stroke-width="1"/>';
      lblY += '<text x="' + (L - 6) + '" y="' + (gy + 3).toFixed(1) + '" text-anchor="end" style="font-size:9px;fill:#9aa0ab;font-family:Inter,system-ui,sans-serif">' + Math.round(wv) + "</text>";
    }
    var wLine = pts.map(function (p, i) { return (i ? "L" : "M") + X(p.day).toFixed(1) + " " + Yw(p.w).toFixed(1); }).join(" ");
    var area = wLine + " L" + X(pts[pts.length - 1].day).toFixed(1) + " " + (T + plotH).toFixed(1) + " L" + X(pts[0].day).toFixed(1) + " " + (T + plotH).toFixed(1) + " Z";
    var wDots = pts.map(function (p) { return '<circle cx="' + X(p.day).toFixed(1) + '" cy="' + Yw(p.w).toFixed(1) + '" r="3" fill="#0a6cf5"/>'; }).join("");
    var bfSvg = "";
    if (hasBf) {
      var bfLine = pts.map(function (p, i) { return (i ? "L" : "M") + X(p.day).toFixed(1) + " " + Ybf(p.bf).toFixed(1); }).join(" ");
      var bfDots = pts.map(function (p) { return '<circle cx="' + X(p.day).toFixed(1) + '" cy="' + Ybf(p.bf).toFixed(1) + '" r="2.5" fill="#10b981"/>'; }).join("");
      bfSvg = '<path d="' + bfLine + '" fill="none" stroke="#10b981" stroke-width="2"/>' + bfDots +
        '<text x="' + (W - Rp + 6) + '" y="' + (T + 4) + '" style="font-size:9px;fill:#10b981;font-family:Inter,system-ui,sans-serif">' + Math.round(bfHi) + '%</text>' +
        '<text x="' + (W - Rp + 6) + '" y="' + (T + plotH) + '" style="font-size:9px;fill:#10b981;font-family:Inter,system-ui,sans-serif">' + Math.round(bfLo) + "%</text>";
    }
    var xt = pts.map(function (p) { return '<text x="' + X(p.day).toFixed(1) + '" y="' + (H - 12) + '" text-anchor="middle" style="font-size:9px;fill:#9aa0ab;font-family:Inter,system-ui,sans-serif">D' + p.day + "</text>"; }).join("");
    var start = pts[0], goal = pts[pts.length - 1];
    var legend = '<div class="flex items-center gap-4 text-xs mt-2 flex-wrap">' +
      '<span class="flex items-center gap-1.5"><span class="inline-block w-3.5 h-[3px] rounded" style="background:#0a6cf5"></span>Projected weight (lb)</span>' +
      (hasBf ? '<span class="flex items-center gap-1.5"><span class="inline-block w-3.5 h-[3px] rounded" style="background:#10b981"></span>Body fat (%)</span>' : "") +
      '<span class="ml-auto text-[#6b7280]">Day ' + start.day + ': <b class="text-[#16201d]">' + Math.round(start.w) + ' lb</b> → Day ' + goal.day + ': <b class="text-[#0a6cf5]">' + Math.round(goal.w) + " lb</b></span></div>";
    return vizBox("Projected trajectory",
      '<svg width="100%" viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="xMidYMid meet" ' + CADJ + ">" +
        grid + lblY + '<path d="' + area + '" fill="#0a6cf5" opacity="0.08"/><path d="' + wLine + '" fill="none" stroke="#0a6cf5" stroke-width="2.5"/>' + wDots + bfSvg + xt + "</svg>" + legend);
  }

  // Status bar: how the InBody metrics distribute across on-track / watch / priority.
  function statusSummary(its) {
    its = arr(its); if (its.length < 2) return "";
    var cnt = { positive: 0, watch: 0, priority: 0, other: 0 };
    its.forEach(function (it) { var s = (it.status || "").toLowerCase(); if (s === "positive") cnt.positive++; else if (s === "watch") cnt.watch++; else if (s === "priority") cnt.priority++; else cnt.other++; });
    var tot = its.length;
    var segs = [["#10b981", cnt.positive], ["#f59e0b", cnt.watch], ["#ef4444", cnt.priority], ["#cbd2da", cnt.other]];
    var bar = segs.filter(function (s) { return s[1] > 0; }).map(function (s) { return '<div style="width:' + (s[1] / tot * 100).toFixed(2) + "%;background:" + s[0] + '" ' + CADJ + "></div>"; }).join("");
    var chip = function (label, color, n) { return '<div class="flex items-center gap-1.5"><span class="inline-block w-2.5 h-2.5 rounded-full" style="background:' + color + '"></span><span class="font-semibold text-[#16201d]">' + n + '</span><span class="text-[#6b7280]">' + label + "</span></div>"; };
    return '<div class="rounded-xl bg-[#f7f8fa] border border-[#eef0f4] p-4 mb-4"><div class="flex items-center justify-between mb-2 flex-wrap gap-2"><div class="text-[11px] uppercase tracking-wide text-[#0a6cf5] font-semibold">Metrics at a glance</div><div class="flex items-center gap-4 text-sm">' +
      chip("on track", "#10b981", cnt.positive) + chip("to watch", "#f59e0b", cnt.watch) + chip("priority", "#ef4444", cnt.priority) + "</div></div>" +
      '<div class="flex w-full h-3 rounded-full overflow-hidden" ' + CADJ + ">" + bar + "</div>" +
      '<div class="text-xs text-[#9aa0ab] mt-1.5">' + tot + " body-composition metrics analyzed</div></div>";
  }

  function staticCounseling() {
    var block = function (t, lede, items, ic) {
      return '<div class="rounded-xl bg-[#f7f8fa] border border-[#eef0f4] p-4">' + sub(t, ic) +
        '<p class="text-sm text-[#6b7280] mb-2">' + esc(lede) + "</p>" +
        '<ul class="text-sm text-[#4b5563] space-y-1.5">' + bullets(items) + "</ul></div>";
    };
    return card(head("Counseling & behavioral therapy", "The support system that makes it stick", "users") +
      '<div class="grid md:grid-cols-2 gap-4">' +
      block("Intensive Behavioral Therapy (IBT)", "Willpower runs out; habit engineering doesn't. Every Vitality patient gets our structured IBT protocol that rewires triggers, routines, and rewards.",
        ["Identifying emotional and situational eating triggers before they become lapses", "Building micro-habits that compound into sustainable lifestyle change", "Cognitive restructuring around food, body image, and long-term health identity", "Relapse prevention with real-time accountability touchpoints"], "brain") +
      block("Personal counseling & education", "Weight loss without education is temporary; with understanding it's permanent.",
        ["Sustainability education — maintain progress through travel, stress, holidays, and life transitions", "Biomarker literacy — understand your InBody numbers in plain language so every re-scan motivates", "Identity-level change — move from \"I'm on a diet\" to \"This is how I live now\""], "users") +
      block("Registered Dietitian guidance", "Your nutrition plan isn't pulled from a template — it's calibrated by a Registered Dietitian (RD) against your InBody composition, body fat percentage, lean mass, and the specific goals you set with your provider.",
        ["Body-fat-driven targeting — macro splits and calorie ranges are tuned to your current body fat percentage and the percentage you're working toward, not a one-size-fits-all number", "Lean mass protection — protein floors and resistance-fueling strategy designed to preserve (or build) skeletal muscle mass while fat comes off", "Goal-specific plans — fat loss, recomposition, athletic performance, post-bariatric nutrition, or metabolic-health-first eating all get a distinct RD playbook", "Condition-aware nutrition — adjustments for GLP-1 medication side effects, insulin resistance, PCOS, thyroid, GI sensitivities, and food preferences", "Ongoing re-calibration — every InBody re-scan triggers an RD review so your plan evolves with your body, not three months behind it"], "apple") +
      block("Your personal fitness coordinator", "You are not handed a workout sheet and sent away. Every patient is assigned a dedicated fitness coordinator who trains you hands-on and teaches you proper technique so you can confidently execute your personalized plan on your own.",
        ["One-on-one training — your coordinator walks you through every movement in your plan until it becomes second nature", "Technique mastery — learn correct form, tempo, and safety cues so you train effectively and avoid injury", "Gym autonomy — we don't create dependency; we build independence so you can run your program at any gym with confidence", "Plan personalization — exercises and progressions are chosen around your current capacity, injuries, and available equipment", "Facility onboarding — come into our facility, learn your program, ask questions, and leave with a clear path to success in your gym"], "target") +
      "</div>");
  }
  function staticFacility() {
    var tile = function (t, d, ic) { return '<div class="rounded-xl bg-[#f7f8fa] border border-[#eef0f4] p-4"><div class="font-semibold text-sm text-[#16201d] flex items-center gap-2">' + icon(ic, "w-4 h-4") + "<span>" + esc(t) + '</span></div><div class="text-xs text-[#6b7280] mt-1">' + esc(d) + "</div></div>"; };
    return card(head("Vitality Academies", "Your home base for transformation", "building") +
      '<p class="text-sm text-[#4b5563] leading-relaxed mb-4">This isn\'t a telehealth-only program from your couch. Vitality Academies is our physical headquarters — a real facility built for real transformation.</p>' +
      '<div class="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">' +
      tile("Workout facility", "Train on-site with equipment and space designed for your program", "dumbbell") +
      tile("Lecture rooms", "Live education on nutrition, metabolism, and habit science", "users") +
      tile("Nurse office", "On-site consults, medication administration, and clinical check-ins", "stethoscope") +
      tile("Vitals & wellness checks", "Blood pressure monitoring, injection administration, progress tracking", "heart") +
      "</div>" +
      '<div class="rounded-xl bg-[#eaf2ff] border border-[#d6e6ff] p-4"><div class="font-semibold text-sm text-[#0a3d7a] mb-2 flex items-center gap-2">' + icon("building", "w-4 h-4") + "<span>On-site highlights</span></div><ul class=\"text-sm text-[#0a3d7a] space-y-1.5\">" +
      '<li class="flex gap-2">' + icon("pin", "w-4 h-4") + "<span>On-site InBody 570 scanning for precise body composition tracking</span></li>" +
      '<li class="flex gap-2">' + icon("stethoscope", "w-4 h-4") + "<span>Clinical oversight from licensed medical professionals</span></li>" +
      '<li class="flex gap-2">' + icon("users", "w-4 h-4") + "<span>Community of patients and providers walking the same journey</span></li>" +
      '</ul><p class="text-sm font-medium text-[#0a3d7a] mt-3 pt-3 border-t border-[#cfe0fb]">Everything under one roof — scans, workouts, consults, injections, education — all at Vitality Academies. The difference between a program you download and a place that has your back.</p></div>');
  }

  // ── DYNAMIC per-patient sections ──
  function execSummary(hb) {
    if (!hb.executive_summary && !hb.inbody_analysis) return "";
    return card(head("Personalized transformation plan", "Your executive summary", "sparkle") +
      (hb.executive_summary ? '<div class="text-sm text-[#4b5563] leading-relaxed"><p>' + para(hb.executive_summary) + "</p></div>" : "") +
      (hb.inbody_analysis ? '<div class="text-sm text-[#4b5563] leading-relaxed mt-4 pt-4 border-t border-[#eef0f4]"><p class="text-[11px] uppercase tracking-wide text-[#0a6cf5] font-semibold mb-1">InBody analysis</p><p>' + para(hb.inbody_analysis) + "</p></div>" : ""));
  }
  function interpretations(hb) {
    var its = arr(hb.interpretations); if (!its.length) return "";
    var rows = its.map(function (it) {
      return '<details class="rounded-xl border border-[#eef0f4] bg-[#fbfcfe]"><summary class="flex items-center gap-2.5 p-3.5 cursor-pointer">' +
        statusDot(it.status) + '<span class="font-semibold text-sm text-[#16201d]">' + esc(it.metric) + "</span>" +
        '<span class="ml-auto font-mono tabular-nums text-sm text-[#6b7280]">' + esc(it.value || "—") + "</span></summary>" +
        '<div class="px-3.5 pb-3.5 space-y-2 text-sm">' +
        '<div><span class="text-[10px] uppercase tracking-wide text-[#0a6cf5] font-semibold">What it is</span><p class="text-[#4b5563]">' + esc(it.what_it_is) + "</p></div>" +
        '<div><span class="text-[10px] uppercase tracking-wide text-[#0a6cf5] font-semibold">Why it matters</span><p class="text-[#4b5563]">' + esc(it.why_it_matters) + "</p></div>" +
        '<div><span class="text-[10px] uppercase tracking-wide text-[#0a6cf5] font-semibold">What it means for you</span><p class="text-[#16201d] font-medium">' + esc(it.what_it_means_for_you) + "</p></div>" +
        '<div><span class="text-[10px] uppercase tracking-wide text-[#0a6cf5] font-semibold">Recommended action</span><p class="text-[#4b5563]">' + esc(it.recommended_action) + "</p></div>" +
        '<div class="text-[11px] text-[#9aa0ab] pt-1 border-t border-[#f1f3f7]"><span class="font-semibold">Literature basis:</span> ' + esc(it.literature_basis) + "</div></div></details>";
    }).join("");
    return card(head("Complete InBody analysis", "Every metric, decoded", "activity") + statusSummary(its) + '<div class="space-y-2">' + rows + "</div>");
  }
  function aiAnalysis(hb) {
    var ai = hb.ai_analysis; if (!ai || typeof ai !== "object") return "";
    var col = function (t, items, tone) { if (!arr(items).length) return ""; return '<div><div class="text-[11px] uppercase tracking-wide font-semibold mb-1" style="color:' + tone + '">' + esc(t) + '</div><ul class="text-sm text-[#4b5563] space-y-1">' + bullets(items) + "</ul></div>"; };
    var txt = function (t, v) { return v ? "<div>" + sub(t) + '<p class="text-sm text-[#4b5563]">' + esc(v) + "</p></div>" : ""; };
    return card(head("Your body composition analysis", "What your InBody scan is telling us, read by your Vitality Medical Team", "brain") +
      '<div class="grid md:grid-cols-3 gap-4 mb-2">' + col("Strengths", ai.strengths, "#10b981") + col("Risk factors", ai.risk_factors, "#ef4444") + col("Areas for improvement", ai.areas_for_improvement, "#f59e0b") + "</div>" +
      '<div class="grid md:grid-cols-2 gap-x-6 gap-y-1 mt-2">' + txt("Metabolic observations", ai.metabolic_observations) + txt("Body composition analysis", ai.body_composition_analysis) + txt("Lifestyle analysis", ai.lifestyle_analysis) + txt("Exercise readiness", ai.exercise_readiness) + txt("Nutrition readiness", ai.nutrition_readiness) + "</div>");
  }
  function whyPlan(hb) {
    var w = hb.why_we_chose_this_plan; if (!w || typeof w !== "object") return "";
    var rows = Object.keys(w).map(function (k) { return '<div class="rounded-xl bg-[#f7f8fa] border border-[#eef0f4] p-3"><div class="text-[11px] uppercase tracking-wide text-[#0a6cf5] font-semibold">' + esc(k.replace(/_/g, " ")) + '</div><p class="text-sm text-[#4b5563] mt-1">' + esc(w[k]) + "</p></div>"; }).join("");
    return card(head("", "Why we chose this plan", "target") + '<div class="grid md:grid-cols-2 gap-3">' + rows + "</div>");
  }
  function nutrition(hb, opts) {
    opts = opts || {};
    var n = hb.nutrition;
    if (!plainObject(n)) return (opts.showMissing && !isPatient(opts)) ? missingRequired("Nutrition program", "Your eating plan", "apple") : "";
    var dt = n.daily_targets || {};
    var tgt = function (l, v, u) { return v == null ? "" : '<div class="rounded-xl bg-[#f7f8fa] border border-[#eef0f4] p-3 text-center"><div class="font-display text-xl font-semibold text-[#16201d]">' + esc(v) + (u || "") + '</div><div class="text-[10px] uppercase tracking-wide text-[#9aa0ab] font-semibold">' + l + "</div></div>"; };
    var meal = function (slot, m) { if (!m) return "";
      var serv = (m.serving && !servingDuplicatesIngredients(m)) ? " · " + esc(m.serving) : "";
      var txt = '<div class="text-[10px] uppercase tracking-wide text-[#0a6cf5] font-semibold">' + slot + '</div><div class="text-sm font-semibold text-[#16201d]">' + esc(m.name) + ' <span class="text-[#9aa0ab] font-normal">· ' + esc(m.calories) + " kcal · " + esc(m.protein_g) + 'g P</span></div><div class="text-xs text-[#6b7280]">' + esc(ingredientText(m)) + serv + '</div>' + (m.prep ? '<div class="text-xs text-[#9aa0ab] italic">' + esc(m.prep) + "</div>" : "");
      var img = m.image ? '<img src="' + esc(m.image) + '" alt="" loading="lazy" class="hb-mealimg w-14 h-14 rounded-lg object-cover shrink-0 border border-[#eee]">' : "";
      return '<div class="border-l-2 border-[#d6e6ff] pl-3 py-1' + (m.image ? " flex gap-2.5 items-start" : "") + '">' + img + (m.image ? '<div class="min-w-0">' + txt + "</div>" : txt) + "</div>"; };
    var targetCal = num(dt.calories), targetPro = num(dt.protein_g);
    var offDays = [];
    var days = arr(n.week_one_meal_plan).map(function (d, i) {
      var sum = portionOf(d);
      var showK = sum.any ? sum.kcal : num(d.daily_total_calories);
      var showP = sum.any ? sum.pro : num(d.daily_total_protein_g);
      var off = dayOff(sum, targetCal, targetPro);
      if (off) offDays.push(d.day || ("Day " + (i + 1)));
      var tone = off ? "text-amber-800 font-semibold" : "text-[#6b7280]";
      var note = (off && !isPatient(opts)) ? '<div class="text-xs text-amber-800 px-3 pb-2">Outside the approved target of ' + Math.round(targetCal) + " kcal and " + Math.round(targetPro) + " g protein. This total is the meals added together, snack included.</div>" : "";
      return '<details ' + (i === 0 ? "open" : "") + ' class="hb-mealday rounded-xl border border-[#eef0f4] bg-[#fbfcfe]"><summary class="flex items-center justify-between p-3 cursor-pointer"><span class="font-semibold text-sm text-[#16201d]">' + esc(d.day) + '</span><span class="text-xs ' + tone + '">' + esc(showK) + " kcal · " + esc(showP) + 'g protein</span></summary><div class="px-3 pb-3 space-y-2">' + meal("Breakfast", d.breakfast) + meal("Lunch", d.lunch) + meal("Dinner", d.dinner) + meal("Snack", d.snack) + note + "</div></details>";
    }).join("");
    var staff = !isPatient(opts);
    var hold = (staff && offDays.length) ? '<div class="hb-staff-hold rounded-xl bg-amber-50 border border-amber-200 p-3 mb-3 text-sm text-amber-950">These days do not match the approved target of ' + Math.round(targetCal) + " kcal and " + Math.round(targetPro) + " g protein: " + offDays.map(esc).join(", ") + ". The day totals are the meals added together. Do not hand this plan out until those days are inside the target.</div>" : "";
    if (!hold && staff && handbookIsHeld(hb, opts)) hold = '<div class="hb-staff-hold rounded-xl bg-amber-50 border border-amber-200 p-3 mb-3 text-sm text-amber-950">This plan is held. Do not hand this plan out until it is regenerated.</div>';
    var weekMissing = (staff && opts.showMissing && !arr(n.week_one_meal_plan).length) ? '<div class="hb-missing rounded-xl bg-amber-50 border border-amber-200 p-3 mb-3 text-sm text-amber-950">This required section is missing, so the plan is not ready to hand out.</div>' : "";
    var roadmap = arr(n.monthly_roadmap).map(function (m) { return '<div class="rounded-xl bg-[#f7f8fa] border border-[#eef0f4] p-3"><div class="flex items-center justify-between"><div class="font-semibold text-sm text-[#16201d]">Month ' + esc(m.month) + " · " + esc(m.focus) + '</div><span class="text-xs text-[#0a6cf5] font-medium">' + esc(m.calorie_adjustment) + "</span></div>" + (arr(m.key_swaps).length ? '<ul class="text-xs text-[#6b7280] mt-1 space-y-0.5">' + bullets(m.key_swaps) + "</ul>" : "") + "</div>"; }).join("");
    return card(head("Nutrition program", "Your eating plan", "apple") +
      nutritionViz(n, dt) +
      '<div class="grid grid-cols-3 sm:grid-cols-6 gap-2 mb-4">' + tgt("Calories", dt.calories) + tgt("Protein", dt.protein_g, "g") + tgt("Carbs", dt.carbs_g, "g") + tgt("Fat", dt.fat_g, "g") + tgt("Fiber", dt.fiber_g, "g") + tgt("Water", dt.water_oz, "oz") + "</div>" +
      (arr(n.condition_tags).length ? '<div class="text-xs text-[#6b7280] mb-4"><span class="font-semibold">Condition tags:</span> ' + arr(n.condition_tags).map(esc).join(" · ") + "</div>" : "") +
      sub("Week 1 meal plan") + hold + weekMissing + '<div class="space-y-2">' + days + "</div>" +
      (roadmap ? sub("Long-term roadmap") + '<div class="space-y-2">' + roadmap + "</div>" : "") +
      (arr(n.substitution_guide).length ? sub("Substitution guide") + '<ul class="text-sm text-[#4b5563] space-y-1.5">' + bullets(n.substitution_guide) + "</ul>" : ""));
  }
  function workout(hb, opts) {
    opts = opts || {};
    var w = workoutOf(hb);
    var phases = phasesOf(w);
    if (!w || !phases.length) return (opts.showMissing && !isPatient(opts)) ? missingRequired("Workout program", (w && w.program_type) || "Your movement plan", "dumbbell") : "";
    var phaseHtml = phases.map(function (p, i) {
      var sd = p.sample_day || {};
      var ex = arr(sd.exercises).filter(plainObject).map(function (e) {
        var txt = '<div class="text-sm font-semibold text-[#16201d]">' + esc(e.name) + ' <span class="text-[#9aa0ab] font-normal">· ' + esc(e.sets) + " × " + esc(e.reps) + (e.rest_sec ? " · rest " + esc(e.rest_sec) + "s" : "") + '</span></div>' + (e.instructions ? '<div class="text-xs text-[#6b7280]">' + esc(e.instructions) + "</div>" : "") + '<div class="text-[11px] text-[#9aa0ab]">' + (e.easier ? "<b>Easier:</b> " + esc(e.easier) + " · " : "") + (e.harder ? "<b>Harder:</b> " + esc(e.harder) : "") + "</div>" + (e.safety ? '<div class="text-[11px] text-[#9aa0ab]"><b>Safety:</b> ' + esc(e.safety) + "</div>" : "");
        var img = e.image ? '<img src="' + esc(e.image) + '" alt="" loading="lazy" class="hb-eximg w-14 h-14 rounded-lg object-cover shrink-0 border border-[#eee] bg-white">' : "";
        return '<div class="border-l-2 border-[#d6e6ff] pl-3 py-1' + (e.image ? " flex gap-2.5 items-start" : "") + '">' + img + (e.image ? '<div class="min-w-0">' + txt + "</div>" : txt) + "</div>"; }).join("");
      return '<details ' + (i === 0 ? "open" : "") + ' class="rounded-xl border border-[#eef0f4] bg-[#fbfcfe]"><summary class="flex items-center justify-between p-3 cursor-pointer"><span class="font-semibold text-sm text-[#16201d]">' + esc(p.phase) + ' <span class="text-[#9aa0ab] font-normal">· weeks ' + esc(p.weeks) + '</span></span><span class="text-xs text-[#6b7280]">' + (sd.estimated_calorie_burn ? "~" + esc(sd.estimated_calorie_burn) + " kcal · " : "") + esc(sd.difficulty || "") + '</span></summary><div class="px-3 pb-3"><div class="text-xs text-[#6b7280] mb-1"><b>Focus:</b> ' + esc(p.focus) + '</div><div class="text-xs text-[#6b7280] mb-2"><b>Structure:</b> ' + esc(p.weekly_structure) + "</div>" + (sd.title ? '<div class="text-[11px] uppercase tracking-wide text-[#0a6cf5] font-semibold mb-1">Sample day: ' + esc(sd.title) + "</div>" : "") + '<div class="space-y-1.5">' + ex + "</div>" + (sd.coaching_notes ? '<div class="text-xs text-[#9aa0ab] italic mt-2">' + esc(sd.coaching_notes) + "</div>" : "") + "</div></details>";
    }).join("");
    return card(head("Workout program", w.program_type || "Your movement plan", "dumbbell") + '<div class="space-y-2">' + phaseHtml + "</div>");
  }
  function habits(hb) {
    var hs = arr(hb.habits); if (!hs.length) return "";
    var rows = hs.map(function (h) { return '<div class="rounded-xl bg-[#f7f8fa] border border-[#eef0f4] p-3"><div class="font-semibold text-sm text-[#16201d]">Week ' + esc(h.week) + " · " + esc(h.habit) + '</div><div class="text-xs text-[#6b7280] mt-1">' + esc(h.why_it_matters) + '</div>' + (h.expected_benefit ? '<div class="text-xs text-[#0a7a3d] mt-0.5">' + esc(h.expected_benefit) + "</div>" : "") + (h.success_strategy ? '<div class="text-xs text-[#9aa0ab] mt-0.5"><b>How:</b> ' + esc(h.success_strategy) + "</div>" : "") + "</div>"; }).join("");
    return card(head("", "Weekly habit progression", "calendar") + '<div class="grid md:grid-cols-2 gap-3">' + rows + "</div>");
  }
  function projections(hb, opts) {
    opts = opts || {};
    var ps = projectionList(hb);
    if (!ps.length) return (opts.showMissing && !isPatient(opts)) ? missingRequired("", "Progress projections", "trending") : "";
    var rows = ps.map(function (p) {
      return '<div class="rounded-xl bg-[#f7f8fa] border border-[#eef0f4] p-4 flex gap-4 items-center">' +
        '<div class="shrink-0 text-center" style="width:92px">' +
          '<div class="text-[10px] uppercase tracking-wide text-[#0a6cf5] font-semibold">Day ' + esc(p.day) + '</div>' +
          '<div class="font-display text-2xl font-semibold text-[#16201d] leading-none mt-1">' + esc(p.projected_weight_lb) + '<span class="text-sm text-[#9aa0ab]"> lb</span></div>' +
          '<div class="text-[11px] text-[#6b7280] mt-1">' + esc(p.projected_body_fat_pct) + '% BF</div>' +
        '</div>' +
        '<div class="text-sm text-[#4b5563] leading-relaxed">' + esc(p.milestone) + '</div>' +
      '</div>';
    }).join("");
    return card(head("", "Progress projections", "trending") + projectionChart(ps) + '<div class="space-y-3">' + rows + "</div>");
  }
  function nextScan(hb) {
    if (!hb.next_inbody_recommendation_days) return "";
    return card('<div class="flex items-center justify-between"><div><h2 class="font-display text-base font-semibold text-[#16201d] flex items-center gap-2">' + icon("scan", "w-4 h-4") + '<span>Next InBody scan</span></h2><p class="text-sm text-[#6b7280] mt-0.5">Re-scan to recalibrate your plan against real progress.</p></div><div class="text-right"><div class="font-display text-2xl font-semibold text-[#0a6cf5]">' + esc(hb.next_inbody_recommendation_days) + '</div><div class="text-[10px] uppercase tracking-wide text-[#9aa0ab] font-semibold">days</div></div></div>');
  }

  function staticNotes() {
    var lined = function (n) { var s = ""; for (var i = 0; i < n; i++) s += '<div style="border-bottom:1px solid #e3e7ec;height:30px"></div>'; return s; };
    var block = function (t, n) {
      return '<div class="hb-note-block mt-5"><div class="text-[11px] uppercase tracking-[0.14em] text-[#0a6cf5] font-semibold mb-2">' + esc(t) + "</div>" + lined(n) + "</div>";
    };
    return card(head("For your journey", "Notes & questions", "pen") +
      '<p class="text-sm text-[#6b7280]">Use this space throughout your program, and bring it to each visit with your care team.</p>' +
      block("Weekly check-in notes", 5) +
      block("Progress observations", 4) +
      block("Questions for your provider", 4) +
      block("General questions", 4));
  }
  // Sources & references: Fred's 15 vetted open resources, with REAL clickable URLs (the Lovable
  // reference listed names only). Same fixed list on every handbook. DeBry to sign off the list.
  function references() {
    var SRC = function (name, url, desc) {
      return '<li class="py-1.5 border-b border-[#f1f3f7] last:border-0">' +
        '<a href="' + url + '" target="_blank" rel="noopener noreferrer" class="text-sm font-semibold text-[#0a6cf5] hover:underline">' + esc(name) + '</a>' +
        '<span class="text-xs text-[#6b7280]"> · ' + esc(desc) + '</span></li>';
    };
    var NUTRITION = [
      SRC("USDA FoodData Central", "https://fdc.nal.usda.gov", "Gold-standard, open-source repository for nutrient data."),
      SRC("Nutrition.gov", "https://www.nutrition.gov", "USDA-curated, evidence-based nutrition guidance."),
      SRC("ADA Diabetes Food Hub", "https://diabetesfoodhub.org", "American Diabetes Association recipes and meal-planning tools."),
      SRC("Mealie", "https://mealie.io", "Open recipe manager for building custom recipe databases."),
      SRC("Open Food Facts", "https://world.openfoodfacts.org", "Open database for barcode scanning and spotting ultra-processed foods."),
      SRC("Academy of Nutrition and Dietetics EAL", "https://www.andeal.org", "The Academy's Evidence Analysis Library of dietetics research.")
    ].join("");
    var EXERCISE = [
      SRC("ExRx.net", "https://exrx.net", "Gold-standard database for exercise execution, kinesiology, and muscle maps."),
      SRC("ACE Exercise Library", "https://www.acefitness.org/resources/everyone/exercise-library/", "American Council on Exercise library by body part and equipment."),
      SRC("NASM", "https://www.nasm.org", "National Academy of Sports Medicine training resources."),
      SRC("CrossFit", "https://www.crossfit.com", "Functional-movement standards and exercise demonstrations."),
      SRC("Science for Sport", "https://www.scienceforsport.com", "Evidence-based strength, conditioning, and training templates."),
      SRC("Strength and Conditioning Research", "https://sandcresearch.medium.com", "Research reviews on resistance training and body composition."),
      SRC("Chris Beardsley", "https://sandcresearch.medium.com", "Applied strength-training and hypertrophy science."),
      SRC("ExRx Strength Standards", "https://exrx.net/Testing/WeightLifting/StrengthStandards", "Data-backed tables for relative strength by body weight and sex."),
      SRC("1RM Calculator", "https://exrx.net/Calculators/OneRepMax", "One-rep-max estimation for programming load.")
    ].join("");
    return card(
      head("Evidence base", "Sources & references", "activity") +
      '<p class="text-sm text-[#6b7280] mb-3">Your nutrition and training plan draws on these vetted, open resources. Tap any name to open the source directly.</p>' +
      sub("Nutrition") + '<ul class="mt-1">' + NUTRITION + "</ul>" +
      sub("Exercise & training") + '<ul class="mt-1">' + EXERCISE + "</ul>"
    );
  }
  function sectionPlaceholder(label) {
    return '<div class="rounded-2xl border border-dashed border-[#d6e6ff] bg-[#f7faff] p-8 text-center"><div class="text-sm text-[#6b7280]"><span class="inline-flex items-center justify-center gap-2"><span class="w-2 h-2 rounded-full bg-[#0a6cf5] animate-pulse"></span>Generating ' + esc(label) + "…</span></div></div>";
  }
  function statusBanner(status) {
    if (status === "generating") return '<div class="hb-status-banner rounded-xl bg-[#eaf2ff] border border-[#d6e6ff] p-3 text-sm text-[#0a3d7a]">Personal Transformation Plan generating · sections appear below as they finish.</div>';
    if (status === "partial") return '<div class="hb-status-banner rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">Some sections could not be generated. Content below may be incomplete.</div>';
    if (status === "complete") return '<div class="hb-status-banner rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-900">Personal Transformation Plan complete.</div>';
    return "";
  }

  // Compact on-screen header (hidden on print — the full cover page takes over).
  function screenHeader(hb, p) {
    var programType = (workoutOf(hb) && workoutOf(hb).program_type) || "Personalized";
    return '<section class="hb-screen-cover hb-card rounded-2xl border border-[#e6e9ee] bg-white p-6 shadow-[0_1px_2px_rgba(16,32,29,.04)]"><div class="flex items-center justify-between flex-wrap gap-3"><div><p class="text-[11px] uppercase tracking-[0.2em] text-[#0a6cf5] font-semibold">Personal Transformation Plan</p><h1 class="font-display text-2xl font-semibold text-[#16201d] mt-1">' + esc(((p.first || "") + " " + (p.last || "")).trim()) + '</h1></div><div class="text-right text-xs text-[#6b7280]"><div><span class="uppercase tracking-wide text-[#9aa0ab]">Program</span><br><span class="font-medium text-[#16201d]">' + esc(programType) + '</span></div><div class="mt-1.5"><span class="uppercase tracking-wide text-[#9aa0ab]">Provider</span><br><span class="font-medium text-[#16201d]">Vitality Academies</span></div></div></div></section>';
  }

  // Full-page PRINT cover (hidden on screen, full page on print).
  function printCover(hb, p, opts) {
    var name = ((p.first || "") + " " + (p.last || "")).trim() || "Your Vitality Plan";
    var programType = (workoutOf(hb) && workoutOf(hb).program_type) || p.program_type || "Personalized program";
    var days = hb.program_length_days || (opts && opts.program_length_days) || 90;
    var issued;
    try { issued = new Date(opts && opts.generated_at ? opts.generated_at : Date.now()).toLocaleDateString("en-US", { year: "numeric", month: "numeric", day: "numeric" }); } catch (e) { issued = ""; }
    var metaCell = function (l, v) { return '<div><div class="text-[10px] uppercase tracking-[0.18em] text-[#9aa0ab] font-semibold">' + esc(l) + '</div><div class="font-semibold text-[#16201d] mt-1">' + esc(v) + "</div></div>"; };
    return '<div class="hb-cover">' +
      '<div class="hb-cover-top">' +
        '<img class="hb-logo" src="https://vitalityweightloss.health/assets/logo-icon.png" alt="Vitality">' +
        '<div class="hb-vbis-lockup"><div class="hb-vbis-title">VBIS</div><div class="hb-vbis-name">Vitality Body Intelligence System</div></div>' +
        '<span class="hb-cover-kicker">Personal Transformation Plan</span>' +
      "</div>" +
      '<div class="hb-cover-main">' +
        '<p class="text-[12px] uppercase tracking-[0.22em] text-[#0a6cf5] font-semibold mb-3">Personal Transformation Plan</p>' +
        '<h1 class="hb-cover-name">' + esc(name) + "</h1>" +
        '<p class="hb-cover-sub">' + esc(days) + "-day Vitality program</p>" +
      "</div>" +
      '<div class="hb-cover-meta">' + metaCell("Issued", issued) + metaCell("Program type", programType) + metaCell("Provider", "Vitality Academies") + "</div>" +
      "</div>";
  }

  // Print stylesheet: show cover, expand collapsed sections, page breaks, brand cover layout.
  var PRINT_CSS =
    '<style id="hb-print-css">' +
    '.hb-cover{display:none}' +
    '.hb-print-block{display:none}' +
    '@media print{' +
    '.hb-not-ready .hb-card,.hb-not-ready .hb-cover,.hb-not-ready .hb-screen-cover,.hb-not-ready .hb-status-banner{display:none!important}' +
    '.hb-not-ready .hb-print-block{display:block!important}' +
    '@page{margin:0.65in}' +                          /* per-page top/bottom breathing room on every page */
    'body{-webkit-print-color-adjust:exact;print-color-adjust:exact;padding:0!important;max-width:none!important}' +
    '.hb-screen-cover,.hb-status-banner{display:none!important}' +
    /* print on white: gray inner boxes waste ink and look muddy — keep them white (the blue facility box stays) */
    '.bg-\\[\\#f7f8fa\\],.bg-\\[\\#fbfcfe\\],.bg-\\[\\#fafbff\\]{background:#fff!important}' +
    '.hb-cover{display:flex!important;flex-direction:column;justify-content:space-between;min-height:9.1in;break-after:page;page-break-after:always}' +
    '.hb-cover-top{display:flex;align-items:center;gap:16px;border-bottom:1px solid #e6e9ee;padding-bottom:18px;font-family:Inter,system-ui,sans-serif}' +
    '.hb-logo{height:48px;width:auto}' +
    '.hb-vbis-lockup{line-height:1.05}' +
    '.hb-vbis-title{font-family:Montserrat,Inter,sans-serif;font-weight:700;font-size:23px;letter-spacing:.04em;color:#16201d}' +
    '.hb-vbis-name{font-size:11px;letter-spacing:.17em;text-transform:uppercase;color:#6b7280;margin-top:3px}' +
    '.hb-cover-kicker{margin-left:auto;font-size:13px;font-weight:600;color:#16201d}' +
    '.hb-cover-main{margin-top:auto;margin-bottom:auto;padding:24px 0}' +
    '.hb-cover-name{font-family:Georgia,"Times New Roman",serif;font-size:58px;line-height:1.02;font-weight:600;color:#16201d;letter-spacing:-1px}' +
    '.hb-cover-sub{font-family:Inter,system-ui,sans-serif;font-size:20px;color:#4b5563;margin-top:8px}' +
    '.hb-cover-meta{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;border-top:1px solid #e6e9ee;padding-top:18px;font-family:Inter,system-ui,sans-serif}' +
    /* FLOW the sections: strip the outer section-card box so content fills pages instead of */
    /* drawing a border around empty space / running down every page edge. */
    /* clear air between sections (margin-bottom on the card itself, so .hb-card margin doesn't override it) */
    '.hb-card{break-inside:auto!important;border:0!important;box-shadow:none!important;border-radius:0!important;padding:0!important;margin:0 0 46px 0!important;background:transparent!important}' +
    /* keep eyebrow + serif title + sub-headings glued to the first block -> no orphaned headers */
    '.hb-card>p:first-child,.hb-card>h2,.hb-sub{break-after:avoid}' +
    'p{orphans:3;widows:3}' +
    /* long-text 2-col grids (readiness, rationale, counseling) -> single full-width column in print */
    '.md\\:grid-cols-2{grid-template-columns:1fr!important}' +
    /* box atoms whole, EXCEPT large meal-days which may break between meals so they don't leave giant gaps */
    '.rounded-xl:not(.hb-mealday){break-inside:avoid}' +
    '.hb-note-block{break-inside:avoid}' +
    '.hb-mealday{break-inside:auto!important}' +
    '.hb-mealday .border-l-2{break-inside:avoid}' +  /* never split a single meal */
    'details:not(.hb-mealday){break-inside:avoid}' +
    'details>summary{list-style:none}' +
    'details>summary::-webkit-details-marker{display:none}' +
    'details>*:not(summary){display:block!important}' +
    '.grid>*{break-inside:avoid}' +
    '}' +
    "</style>";

  window.renderVbisHandbook = function (hb, opts) {
    opts = opts || {};
    hb = normalizeHandbook(hb);
    opts = withReview(hb, opts);
    if (isPatient(opts) && !opts._review.ready) return noDash(patientPendingHtml());
    var shell = rootShell(opts);
    var p = opts.patient || {};
    return PRINT_CSS + noDash('<div class="' + shell.className + '">' + shell.block + [
      printCover(hb, p, opts), screenHeader(hb, p),
      execSummary(hb), interpretations(hb), aiAnalysis(hb), whyPlan(hb),
      nutrition(hb, opts), workout(hb, opts), habits(hb), projections(hb, opts), nextScan(hb),
      staticCounseling(), staticFacility(), references(), staticNotes(),
    ].filter(Boolean).join("") + "</div>");
  };

  // Progressive renderer — placeholders for sections not yet ready while status is generating/partial.
  window.renderVbisHandbookProgressive = function (hb, opts) {
    opts = opts || {};
    hb = normalizeHandbook(hb);
    opts = withReview(hb, opts);
    if (isPatient(opts) && !opts._review.ready) return noDash(patientPendingHtml());
    var shell = rootShell(opts);
    var ready = opts.sections_ready || [];
    var status = opts.status;
    var isLive = status === "generating" || status === "partial";
    var has = function (k) { return ready.indexOf(k) >= 0; };
    var slot = function (key, label, fn) {
      if (has(key)) return fn(hb);
      if (isLive) return sectionPlaceholder(label);
      return fn(hb);
    };
    var p = opts.patient || {};
    var parts = [
      shell.block,
      printCover(hb, p, opts),
      statusBanner(status),
      screenHeader(hb, p),
      slot("overview", "Executive summary & clinical overview", execSummary),
      slot("interpretations", "InBody metric interpretations", interpretations),
      has("overview") ? aiAnalysis(hb) : (isLive ? "" : aiAnalysis(hb)),
      has("overview") ? whyPlan(hb) : (isLive ? "" : whyPlan(hb)),
      slot("nutrition", "Nutrition program (7-day meal plan)", function (h) { return nutrition(h, opts); }),
      slot("program", "Workout program, habits & projections", function (h) {
        return [workout(h, opts), habits(h), projections(h, opts), nextScan(h)].filter(Boolean).join("");
      }),
    ];
    if (status === "complete") parts.push(staticCounseling(), staticFacility(), references(), staticNotes());
    return PRINT_CSS + noDash('<div class="' + shell.className + '">' + parts.filter(Boolean).join("") + "</div>");
  };

  window.vbisNormalizeHandbook = normalizeHandbook;
  window.vbisPlanReview = function (hb, opts) { return planReview(hb, opts); };
  window.vbisPatientPendingMessage = PATIENT_PENDING;
})();
