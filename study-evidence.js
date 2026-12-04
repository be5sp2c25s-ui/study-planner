(function exposeStudyEvidence(root) {
  'use strict';

  const SOURCES = ['jokbo', 'expected', 'mock'];
  const MODES = ['exam', 'instant', 'guide'];
  const RESULTS = ['correct', 'incorrect', 'unknown'];
  const RATIONALES = ['explained', 'recognized', 'blocked'];
  const CONFIDENCE = ['sure', 'unsure'];
  const REASONS = ['knowledge', 'mistake'];
  const PHASES = ['baseline', 'final'];
  const pick = (value, permitted) => permitted.includes(value) ? value : null;
  const dayValue = value => Number.isInteger(value) && value > 0 ? value : null;
  const elapsedValue = value => Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
  const safeText = (value, length = 300) => typeof value === 'string' ? value.trim().slice(0, length) : '';
  const examId = lecture => String(lecture.id);
  const same = (first, second) => String(first) === String(second);
  const evidence = state => state?.studyEvidence || {};
  const allAttempts = state => Array.isArray(evidence(state).attempts) ? evidence(state).attempts : [];
  const routeName = kind => kind === 'guide' ? '족보 먼저' : kind === 'notes' ? '압축본 먼저' : '루트 미확인';
  const phaseName = phase => phase === 'baseline' ? '중간 점검' : '실전 모의고사';
  const isChecked = attempt => attempt.result !== 'unknown' || Boolean(attempt.rationale);
  const isDelayed = attempt => dayValue(attempt.studiedDay) != null && attempt.day > attempt.studiedDay;

  function writeEvidence(state) {
    if (!state.studyEvidence || typeof state.studyEvidence !== 'object') {
      state.studyEvidence = { version: 1, attempts: [], studyDays: {}, reflection: '' };
    }
    const box = state.studyEvidence;
    if (!Array.isArray(box.attempts)) box.attempts = [];
    if (!box.studyDays || typeof box.studyDays !== 'object') box.studyDays = {};
    return box;
  }

  function studiedDay(state, lectureId, through = Infinity) {
    const observed = dayValue(evidence(state).studyDays?.[lectureId]);
    const enc = dayValue(state.lec?.[lectureId]?.enc);
    return [observed, enc].filter(day => day != null && day <= through).sort((a, b) => b - a)[0] ?? null;
  }

  function noteStudied(state, lectureId, day) {
    if (!state?.lec?.[lectureId] || dayValue(day) == null) return false;
    const box = writeEvidence(state);
    box.studyDays[lectureId] = Math.max(day, box.studyDays[lectureId] || 0);
    return true;
  }

  function normalizeAttempt(state, lectureId, observation) {
    const day = dayValue(observation?.day);
    if (!state?.lec?.[lectureId] || day == null) return null;
    const source = pick(observation.source, SOURCES) || 'expected';
    const mode = pick(observation.mode, MODES);
    const at = Number.isFinite(Date.parse(observation.at)) ? new Date(observation.at).toISOString() : null;
    return {
      id: safeText(observation.id, 400) || (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`),
      lectureId: String(lectureId),
      day,
      at,
      studiedDay: dayValue(observation.studiedDay) ?? studiedDay(state, lectureId, day),
      questionId: safeText(observation.questionId, 180),
      source,
      mode,
      route: pick(observation.route, ['guide', 'notes']) || (mode === 'guide' ? 'guide' : null),
      phase: pick(observation.phase, PHASES),
      form: safeText(observation.form, 80),
      elapsedSeconds: elapsedValue(observation.elapsedSeconds),
      result: pick(observation.result, RESULTS) || 'unknown',
      fresh: typeof observation.fresh === 'boolean' ? observation.fresh : null,
      rationale: pick(observation.rationale, RATIONALES),
      confidence: pick(observation.confidence, CONFIDENCE),
      reason: pick(observation.reason, REASONS),
      reserved: observation.reserved === true || source === 'mock'
    };
  }

  function record(state, lectureId, observation) {
    const item = normalizeAttempt(state, lectureId, observation);
    if (!item) return null;
    const attempts = writeEvidence(state).attempts;
    const index = attempts.findIndex(attempt => attempt.id === item.id);
    if (index < 0) {
      attempts.push(item);
    } else {
      const previous = attempts[index];
      item.studiedDay = previous.studiedDay ?? item.studiedDay;
      item.route = item.route || previous.route || null;
      item.phase = item.phase || previous.phase || null;
      item.form = item.form || previous.form || '';
      item.elapsedSeconds ??= previous.elapsedSeconds ?? null;
      attempts[index] = item;
    }
    return item;
  }

  function compareAttempts(left, right) {
    return left.day - right.day || (left.at && right.at ? left.at.localeCompare(right.at) : 0);
  }

  function oneLecture(state, day, lectureId) {
    const items = allAttempts(state)
      .filter(item => same(item.lectureId, lectureId) && item.day <= day)
      .sort(compareAttempts);
    const visible = items.filter(isChecked);
    const fresh = visible.filter(item => item.fresh === true);
    return { items, visible, fresh, delayed: fresh.filter(isDelayed), latest: visible.at(-1) || null };
  }

  function counts(attempts) {
    const answered = attempts.filter(item => item.result !== 'unknown');
    const reasoned = attempts.filter(item => item.rationale);
    return {
      total: attempts.length,
      answered: answered.length,
      correct: answered.filter(item => item.result === 'correct').length,
      rated: reasoned.length,
      explained: reasoned.filter(item => item.rationale === 'explained' && item.result !== 'incorrect').length
    };
  }

  function mockCounts(attempts) {
    const lastTimed = attempts.filter(item => elapsedValue(item.elapsedSeconds) != null).sort(compareAttempts).at(-1);
    return { ...counts(attempts), elapsedSeconds: lastTimed?.elapsedSeconds ?? null };
  }

  function duration(seconds) {
    if (elapsedValue(seconds) == null) return '';
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    return minutes ? minutes + '분 ' + remainder + '초' : remainder + '초';
  }

  function nextReview(state, today, lectureId) {
    const completedDay = studiedDay(state, lectureId, today);
    if (!completedDay) return null;
    const items = oneLecture(state, today, lectureId);
    const last = items.latest;
    const suggestion = (from, gap, label, reason, priority) => {
      const exam = dayValue(state.examDay);
      if (exam && from >= exam) return null;
      const day = Math.min(from + gap, exam ?? Infinity);
      return { lectureId, day, label, reason, priority };
    };
    if (!last || completedDay > last.day) {
      return suggestion(completedDay, 1, '해설 없이 새 문제 1문항', '압축본을 본 뒤 하루를 두고 첫 인출을 확인해요.', 2);
    }
    if (last.reason === 'mistake') {
      return suggestion(last.day, 1, '발문 조건 표시 연습', '준비한 답을 고르기 전에 제외·옳은 것·시간 순서를 표시해요.', 1);
    }
    if (last.result === 'incorrect' && last.confidence === 'sure') {
      return suggestion(last.day, 1, '단서를 바꾼 새 문제 1문항', '확신하고 틀린 판단이 어떤 조건에서 달라지는지 확인해요.', 0);
    }
    if (last.result === 'incorrect' || last.rationale === 'blocked' || last.reason === 'knowledge') {
      return suggestion(last.day, 1, '압축본 근거 확인 → 인출', '막힌 기준만 짧게 보고 덮은 뒤 내 말로 꺼내요.', 0);
    }
    if (last.rationale === 'recognized' || last.confidence === 'unsure') {
      return suggestion(last.day, 1, '선지 없이 답과 이유 설명', '익숙한 답을 알아봤어요. 선지 없이 같은 기준을 떠올려요.', 1);
    }
    if (last.fresh === true && isDelayed(last) && last.rationale === 'explained' && last.result !== 'incorrect') {
      return suggestion(last.day, 3, '새 문제로 다시 확인', '시간을 두고 처음 본 문항에서 근거를 설명했어요.', 3);
    }
    return suggestion(last.day, 1, '새 문제에서 근거 확인', '풀이 경험을 바탕으로 다른 문항에서 같은 판단을 확인해요.', 2);
  }

  function due(state, day, lectures) {
    return lectures
      .map(lecture => nextReview(state, day, lecture.id))
      .filter(item => item && item.day <= day)
      .sort((left, right) => left.priority - right.priority || left.day - right.day);
  }

  function summary(state, day, lectures) {
    const allowed = new Set(lectures.map(examId));
    const observations = allAttempts(state).filter(item => allowed.has(item.lectureId) && item.day <= day);
    const fresh = observations.filter(item => item.fresh === true && isChecked(item));
    const delayed = fresh.filter(isDelayed);
    return {
      scope: lectures.length,
      studied: lectures.filter(lecture => studiedDay(state, lecture.id, day) != null).length,
      supported: new Set(fresh.map(item => item.lectureId)).size,
      fresh: counts(fresh),
      delayed: counts(delayed),
      baseline: mockCounts(fresh.filter(item => item.reserved && item.phase === 'baseline')),
      final: mockCounts(fresh.filter(item => item.reserved && item.phase === 'final')),
      untaggedMock: observations.filter(item => item.reserved && !item.phase).length
    };
  }

  function labelKey(value) {
    return safeText(value).normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
  }

  function buildLectureIndex(lectures) {
    const index = new Map();
    for (const lecture of lectures) {
      for (const label of [lecture.label, lecture.title, ...(lecture.aliases || [])]) {
        const key = labelKey(label);
        if (!key) continue;
        if (!index.has(key)) index.set(key, lecture.id);
        else if (!same(index.get(key), lecture.id)) index.set(key, null);
      }
    }
    return index;
  }

  function titleWithoutCode(value) {
    return safeText(value).replace(/^(?:\d+\s*강(?:\s*[-+]\s*\d+\s*강)*|[\w-]+\d+)\s*[.·:]\s*/u, '');
  }

  function normalizePath(value) {
    return safeText(value, 1000).normalize('NFKC').replace(/\\/g, '/').replace(/^\/*|\/*$/g, '').toLowerCase();
  }

  function importCbt(state, raw, context) {
    if (typeof raw !== 'string' || raw.length > 2_000_000) {
      throw new Error('한 세션씩 복사해 주세요.');
    }
    let payload;
    try { payload = JSON.parse(raw); }
    catch { throw new Error('공통 CBT에서 학습 기록을 복사한 뒤 다시 붙여넣어 주세요.'); }
    if (payload?.kind !== 'study-planner-cbt' || payload.version !== 1 || !Array.isArray(payload.attempts)) {
      throw new Error('공통 CBT의 학습 기록 형식을 확인해 주세요.');
    }
    const incomingPath = normalizePath(payload.blockPath);
    const plannerPath = normalizePath(context.blockPath);
    const bothHaveFolders = incomingPath.includes('/') && plannerPath.includes('/');
    const sameBlock = labelKey(payload.block) && labelKey(payload.block) === labelKey(context.blockName);
    if (!(incomingPath && incomingPath === plannerPath) && (bothHaveFolders || !sameBlock)) {
      throw new Error('CBT 과목과 현재 플래너 블록이 달라요.');
    }
    const index = buildLectureIndex(context.lectures);
    const existing = new Map(allAttempts(state).map(item => [item.id, item]));
    const stats = { added: 0, updated: 0, duplicate: 0, unmatched: 0, invalid: 0 };
    for (const row of payload.attempts) {
      if (!row || typeof row !== 'object' || !safeText(row.at, 60) || !safeText(row.attemptId, 240)) {
        stats.invalid++;
        continue;
      }
      const lectureId = index.get(labelKey(row.lecture)) ?? index.get(labelKey(titleWithoutCode(row.lecture)));
      if (lectureId == null) { stats.unmatched++; continue; }
      const day = context.dayFromTimestamp(row.at);
      if (dayValue(day) == null) { stats.invalid++; continue; }
      const id = 'cbt:' + safeText(row.attemptId, 240);
      const prior = existing.get(id);
      if (prior && !same(prior.lectureId, lectureId)) { stats.unmatched++; continue; }
      const reserved = row.reserved === true || row.source === 'mock';
      const item = normalizeAttempt(state, lectureId, {
        ...row, id, day, reserved,
        phase: reserved ? (context.phase || row.phase || payload.phase || payload.mock?.phase) : null,
        form: row.form || payload.mock?.id,
        elapsedSeconds: reserved ? (row.elapsedSeconds ?? payload.mock?.elapsedSeconds ?? payload.elapsedSeconds) : null,
        route: row.route || context.learningRoute?.(lectureId)
      });
      if (!item) { stats.invalid++; continue; }
      if (prior) {
        item.studiedDay = prior.studiedDay ?? item.studiedDay;
        item.rationale ||= prior.rationale;
        item.confidence ||= prior.confidence;
        item.reason ||= prior.reason;
        item.phase ||= prior.phase;
        item.form ||= prior.form;
        item.elapsedSeconds ??= prior.elapsedSeconds ?? null;
        item.route ||= prior.route;
        if (item.result === 'unknown') item.result = prior.result;
        if (item.fresh === null) item.fresh = prior.fresh;
        if (JSON.stringify(item) === JSON.stringify(prior)) { stats.duplicate++; continue; }
        stats.updated++;
      } else {
        stats.added++;
      }
      existing.set(id, item);
    }
    if (stats.added || stats.updated) writeEvidence(state).attempts = [...existing.values()];
    return stats;
  }

  function reflection(state) {
    return safeText(evidence(state).reflection, 1200);
  }

  function setReflection(state, text) {
    writeEvidence(state).reflection = safeText(text, 1200);
  }

  function report(state, day, lectures) {
    const result = summary(state, day, lectures);
    const lines = [
      `신규 공부 ${result.studied}/${result.scope}강 · 처음 보는 문제 확인 ${result.supported}/${result.scope}강`,
      `하루 이상 뒤 처음 풀이 ${result.delayed.total}문항 · 정답 ${ratio(result.delayed.correct, result.delayed.answered)} · 근거 설명 ${ratio(result.delayed.explained, result.delayed.rated)}`
    ];
    for (const phase of PHASES) {
      const phaseStats = result[phase];
      const elapsed = duration(phaseStats.elapsedSeconds);
      lines.push(`${phaseName(phase)}: 처음 본 보관 문항 ${phaseStats.total}개 · 정답 ${ratio(phaseStats.correct, phaseStats.answered)}${elapsed ? ' · 최근 소요 ' + elapsed : ''}`);
    }
    const included = new Set(lectures.map(examId));
    for (const route of ['guide', 'notes', null]) {
      const items = allAttempts(state).filter(item => included.has(item.lectureId) && item.day <= day && item.fresh === true && isDelayed(item) && item.route === route);
      const value = counts(items);
      if (value.total) lines.push(`${routeName(route)}: ${value.total}문항 · 정답 ${ratio(value.correct, value.answered)} · 근거 설명 ${ratio(value.explained, value.rated)}`);
    }
    if (reflection(state)) lines.push('다음 블록에서 바꿀 한 가지: ' + reflection(state));
    return lines.join('\n');
  }

  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
  const ratio = (value, total) => total ? value + '/' + total : '미확인';
  const countLine = (value, count) => `${value} · ${count}문항`;
  const openPanels = new Map();
  const selectedLectures = new Map();

  function lessonMarkup(lecture, options, open) {
    const { state, day, dateLabel } = options;
    const result = oneLecture(state, day, lecture.id);
    const review = nextReview(state, day, lecture.id);
    const date = result.latest ? dateLabel(result.latest.day) : '';
    const newDone = studiedDay(state, lecture.id, day) != null;
    const label = newDone ? '신규 공부 완료' : '신규 공부 전';
    const stats = counts(result.delayed);
    const progress = stats.total
      ? `하루 이상 뒤 정답 ${ratio(stats.correct, stats.answered)} · 근거 설명 ${ratio(stats.explained, stats.rated)}`
      : result.fresh.length ? `처음 본 문제 ${result.fresh.length}문항 · 하루 뒤 확인 전` : '새 문항 확인 전';
    const note = options.noteLink?.(lecture.id);
    const detailKey = 'lecture-' + lecture.id;
    const lastItems = result.visible.slice(-5).reverse();
    const details = lastItems.map(attempt => {
      const experience = attempt.fresh === true ? '처음' : attempt.fresh === false ? '재풀이' : '경험 미확인';
      const check = { correct: '정답', incorrect: '오답', unknown: '미채점' }[attempt.result];
      const recall = { explained: '근거 설명', recognized: '답만 기억', blocked: '인출 막힘' }[attempt.rationale];
      const origin = attempt.id.startsWith('cbt:') ? 'CBT' : '직접 기록';
      return '<li>' + [dateLabel(attempt.day), attempt.questionId, experience, check, recall, origin].filter(Boolean).map(escapeHtml).join(' · ') + '</li>';
    }).join('');
    return `<li class="evidence-lecture">
      <div>
        <h3>${escapeHtml(lecture.label)}</h3>
        <p>${label} · ${escapeHtml(progress)}${date ? ' · 최근 ' + escapeHtml(date) : ''}</p>
        ${review ? `<p class="evidence-next">${escapeHtml(dateLabel(review.day))} · ${escapeHtml(review.label)}</p>` : ''}
      </div>
      <div class="evidence-actions">
        ${options.openLecture ? `<button type="button" data-evidence-open="${escapeHtml(lecture.id)}">작업대</button>` : ''}
        ${note ? `<a href="${escapeHtml(note)}">압축본</a>` : ''}
        <button type="button" data-evidence-record="${escapeHtml(lecture.id)}">풀이 기록</button>
      </div>
      ${details ? `<details data-section="${escapeHtml(detailKey)}"${open.has(detailKey) ? ' open' : ''}>
        <summary>최근 풀이 근거 ${lastItems.length}개</summary><ul>${details}</ul>
      </details>` : ''}
    </li>`;
  }

  function mockMarkup(stats, phase, canOpen) {
    const elapsed = duration(stats.elapsedSeconds);
    const result = stats.total
      ? `정답 ${ratio(stats.correct, stats.answered)} · 처음 본 보관 문항 ${stats.total}개${elapsed ? ' · 최근 소요 ' + elapsed : ''}`
      : '가져온 처음 풀이 기록 없음';
    const label = phaseName(phase);
    const action = phase === 'baseline' ? '중간 점검 풀기' : '막판 실전 시작';
    return `<div class="evidence-mock-row"><div><b>${label}</b><span>${escapeHtml(result)}</span></div>
      ${canOpen ? `<button type="button" data-evidence-mock="${phase}">${action}</button>` : ''}
    </div>`;
  }

  function render(panel, options) {
    if (!panel) return;
    const { state, day, lectures, dateLabel, onChange } = options;
    const block = options.blockId;
    const refresh = (force = false) => {
      if (!force && panel.dataset.block === String(block) && panel.contains(document.activeElement) && document.activeElement.matches('textarea,select,input')) return;
      const visible = summary(state, day, lectures);
      const selected = selectedLectures.get(block);
      const open = openPanels.get(block) || new Set();
      panel.dataset.block = String(block);
      panel.innerHTML = `<section class="panel evidence-screen">
        <header class="evidence-heading">
          <div><h2>시험 준비</h2><p>${escapeHtml(dateLabel(day))} 기준</p></div>
          <button type="button" data-evidence-import-button>CBT 기록 가져오기</button>
        </header>
        <div class="evidence-metrics">
          <div><span>신규 공부</span><strong>${visible.scope ? ratio(visible.studied, visible.scope) + '강' : '범위 없음'}</strong></div>
          <div><span>처음 보는 문제 확인</span><strong>${visible.scope ? ratio(visible.supported, visible.scope) + '강' : '범위 없음'}</strong></div>
          <div><span>하루 이상 뒤 근거 인출</span><strong>${ratio(visible.delayed.explained, visible.delayed.rated)}</strong><small>${visible.delayed.total ? countLine('첫 풀이', visible.delayed.total) : '첫 풀이 기록 없음'}</small></div>
        </div>
        <details class="evidence-expand" data-section="import"${open.has('import') ? ' open' : ''}>
          <summary>CBT 기록 가져오기</summary>
          <form data-evidence-import class="evidence-form">
            <label>공통 CBT에서 복사한 학습 기록<textarea name="payload" rows="4" required spellcheck="false"></textarea></label>
            <label>보관 세트 구분<select name="phase"><option value="">CBT 기록 기준</option><option value="baseline">중간 점검</option><option value="final">실전 모의고사</option></select></label>
            <button type="submit">기록 반영</button>
          </form>
        </details>
        <details class="evidence-expand" data-section="record"${open.has('record') ? ' open' : ''}>
          <summary>직접 풀이 기록</summary>
          ${lectures.length ? `<form data-evidence-manual class="evidence-form">
            <label>강의<select name="lecture" required>${lectures.map(lecture => `<option value="${escapeHtml(lecture.id)}"${same(lecture.id, selected) ? ' selected' : ''}>${escapeHtml(lecture.label)}</option>`).join('')}</select></label>
            <label>문항 경험<select name="fresh" required><option value="">선택</option><option value="new">해설 없이 처음 풀이</option><option value="seen">이미 본 문항</option><option value="unknown">확인 안 됨</option></select></label>
            <label>근거 인출<select name="rationale" required><option value="">선택</option><option value="explained">답과 근거를 설명함</option><option value="recognized">답은 기억났음</option><option value="blocked">막혔음</option></select></label>
            <label>정오<select name="result"><option value="unknown">미채점</option><option value="correct">맞음</option><option value="incorrect">틀림</option></select></label>
            <label>답을 고르기 전 확신<select name="confidence"><option value="">미기록</option><option value="sure">확실했음</option><option value="unsure">헷갈렸음</option></select></label>
            <label>막힌 이유<select name="reason"><option value="">미기록</option><option value="knowledge">개념·근거</option><option value="mistake">발문 조건·실수</option></select></label>
            <button type="submit">풀이 저장</button>
          </form>` : '<p>시험 범위에 포함된 강의를 추가하면 기록할 수 있어요.</p>'}
        </details>
        <p class="evidence-message" data-evidence-message role="status" aria-live="polite"></p>
        <h2 class="evidence-subtitle">강의별 확인</h2>
        ${lectures.length ? `<ul class="evidence-lectures">${lectures.map(lecture => lessonMarkup(lecture, options, open)).join('')}</ul>` : '<p>시험 범위에 포함된 강의가 없어요.</p>'}
        <section class="evidence-review">
          <h2>모의고사와 블록 회고</h2>
          <p>공통 CBT에서 연습에 쓰지 않을 문제를 보관하고, 처음 푼 세트의 기록을 가져와요.</p>
          ${options.previousReflection ? `<p><b>지난 블록에서 정한 변경</b> · ${escapeHtml(safeText(options.previousReflection, 1200))}</p>` : ''}
          ${mockMarkup(visible.baseline, 'baseline', options.openMock)}
          ${mockMarkup(visible.final, 'final', options.openMock)}
          ${visible.untaggedMock ? `<p>구분 미확인 ${visible.untaggedMock}문항 · 가져올 때 중간 점검 또는 실전 모의고사로 지정할 수 있어요.</p>` : ''}
          <form data-evidence-reflection class="evidence-form">
            <label>다음 블록에서 바꿀 한 가지<textarea name="reflection" rows="2" maxlength="1200" placeholder="내 회고를 한 줄로 남기기">${escapeHtml(reflection(state))}</textarea></label>
            <div class="evidence-actions">
              <button type="submit">회고 저장</button>
              ${options.copyReview ? '<button type="button" data-evidence-copy>시험 회고 프롬프트 복사</button>' : ''}
            </div>
          </form>
        </section>
      </section>`;

      const rememberOpen = () => openPanels.set(block, new Set(
        Array.from(panel.querySelectorAll('details[open]'), details => details.dataset.section)
      ));
      const message = value => { panel.querySelector('[data-evidence-message]').textContent = value; };
      const saved = value => {
        rememberOpen();
        refresh(true);
        onChange();
        message(value);
      };
      const show = name => {
        const details = panel.querySelector(`[data-section="${name}"]`);
        details.open = true;
        rememberOpen();
        details.querySelector('textarea, select')?.focus();
      };
      panel.querySelectorAll('details').forEach(details => details.addEventListener('toggle', rememberOpen));
      panel.querySelector('[data-evidence-import-button]').addEventListener('click', () => show('import'));
      panel.querySelector('[data-evidence-import]').addEventListener('submit', event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        try {
          const stats = importCbt(state, fields.get('payload'), { ...options, phase: fields.get('phase') });
          const parts = [`새 기록 ${stats.added}개`, `갱신 ${stats.updated}개`];
          if (stats.duplicate) parts.push(`이미 있는 기록 ${stats.duplicate}개`);
          if (stats.unmatched) parts.push(`강의 미연결 ${stats.unmatched}개`);
          if (stats.invalid) parts.push(`날짜·기록 미확인 ${stats.invalid}개`);
          if (stats.added || stats.updated) saved(parts.join(' · '));
          else message(parts.join(' · '));
        } catch (error) { message(error.message); }
      });
      panel.querySelector('[data-evidence-manual]')?.addEventListener('submit', event => {
        event.preventDefault();
        const fields = Object.fromEntries(new FormData(event.currentTarget));
        const fresh = fields.fresh === 'unknown' ? null : fields.fresh === 'new';
        selectedLectures.set(block, fields.lecture);
        const item = record(state, fields.lecture, {
          ...fields, fresh, day, at: new Date().toISOString(), route: options.learningRoute?.(fields.lecture)
        });
        if (item) saved('풀이 기록을 저장했어요.');
      });
      panel.querySelectorAll('[data-evidence-record]').forEach(button => button.addEventListener('click', () => {
        selectedLectures.set(block, button.dataset.evidenceRecord);
        panel.querySelector('[data-evidence-manual] select[name="lecture"]').value = button.dataset.evidenceRecord;
        show('record');
      }));
      panel.querySelectorAll('[data-evidence-open]').forEach(button => button.addEventListener('click', () => {
        const id = button.dataset.evidenceOpen;
        options.openLecture(id, nextReview(state, day, id));
      }));
      panel.querySelectorAll('[data-evidence-mock]').forEach(button => button.addEventListener('click', () => {
        options.openMock(button.dataset.evidenceMock, button);
      }));
      panel.querySelector('[data-evidence-reflection]').addEventListener('submit', event => {
        event.preventDefault();
        setReflection(state, new FormData(event.currentTarget).get('reflection'));
        saved('다음 블록에서 바꿀 공부 방식을 저장했어요.');
      });
      panel.querySelector('[data-evidence-copy]')?.addEventListener('click', () => options.copyReview(report(state, day, lectures)));
    };
    refresh();
  }

  const api = { record, noteStudied, nextReview, due, summary, importCbt, report, render };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.StudyEvidence = api;
})(typeof window !== 'undefined' ? window : null);
