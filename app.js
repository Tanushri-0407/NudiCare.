const STORAGE_KEYS = {
  LOGS: 'nudicare_logs_v1',
  DRAFTS: 'nudicare_drafts_v1',
  REMINDERS: 'nudicare_reminders_v1'
};

const DEFAULT_REMINDERS = [
  {
    id: 'rem-seed-1',
    person_name: 'Kavita',
    visit_category: 'immunization',
    reason: 'Pentavalent due follow-up',
    reminder_date: getTomorrowISO(),
    status: 'due',
    source: 'seed'
  },
  {
    id: 'rem-seed-2',
    person_name: 'Meena',
    visit_category: 'newborn',
    reason: 'Postnatal day-7 weight & feeding check',
    reminder_date: getTodayISO(),
    status: 'missed',
    source: 'seed'
  }
];

function getTodayISO() {
  return new Date().toISOString().slice(0, 10);
}

function getTomorrowISO() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
}

function addDaysISO(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors in restricted environments
  }
}

const state = {
  logs: loadJSON(STORAGE_KEYS.LOGS, []),
  drafts: loadJSON(STORAGE_KEYS.DRAFTS, []),
  reminders: loadJSON(STORAGE_KEYS.REMINDERS, DEFAULT_REMINDERS),
  consecutiveSpeechFailures: 0,
  activeCard: null,
  isListening: false,
  recognition: null
};

if (!localStorage.getItem(STORAGE_KEYS.REMINDERS)) {
  saveJSON(STORAGE_KEYS.REMINDERS, state.reminders);
}

function setPipelineState(stage, detail) {
  document.getElementById('pipeline-state').textContent = stage;
  document.getElementById('pipeline-detail').textContent = detail;
}

function speakKannada(text) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'kn-IN';
  utter.rate = 0.95;
  window.speechSynthesis.speak(utter);
}

function switchScreen(screenName) {
  document.querySelectorAll('.screen').forEach((el) => el.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.screen === screenName);
  });
  const target = document.getElementById(`screen-${screenName}`);
  if (target) target.classList.add('active');
}

function extractVisitFromSpeech(transcript) {
  const clean = transcript.trim();
  const lower = clean.toLowerCase();

  let personName = '';
  const nameMatch = clean.match(/\b([A-Z][a-zA-Z]{1,20})\b/);
  if (nameMatch) {
    personName = nameMatch[1];
  } else {
    const firstWord = clean.split(/[\s,]+/)[0] || '';
    personName = firstWord.replace(/[^\p{L}]/gu, '');
  }

  let visitCategory = 'general_followup';
  if (/pregnan|antenatal|tingalu|month|anc|swelling|bp/i.test(lower)) {
    visitCategory = 'antenatal';
  } else if (/baby|newborn|weight|kg|gram|hbnc|feeding/i.test(lower)) {
    visitCategory = 'newborn';
  } else if (/vaccin|immun|polio|pentavalent|bcg|dose/i.test(lower)) {
    visitCategory = 'immunization';
  }

  const missedFollowup = /miss|missed|tapp|bittu|late|overdue|due/i.test(lower);

  let reminderDate = getTomorrowISO();
  if (/today|ivattu/i.test(lower)) {
    reminderDate = getTodayISO();
  } else if (/next week|mundina vara/i.test(lower)) {
    reminderDate = addDaysISO(7);
  } else {
    const dayMatch = lower.match(/\b(\d{1,2})\s*(days?|dina)\b/);
    if (dayMatch) {
      reminderDate = addDaysISO(Number(dayMatch[1]));
    }
  }

  const observations = clean
    .split(/[,.;]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const uncertainFields = [];
  if (!personName || personName.length < 2) {
    uncertainFields.push('person_name');
  }
  if (observations.length === 0) {
    uncertainFields.push('observations');
  }

  const shouldSuggestReminder = missedFollowup || /refer|hospital|check-up|swelling|fever|vaccin/i.test(lower);

  return {
    person_name: personName || 'Unknown',
    visit_category: visitCategory,
    observations: observations.length ? observations : [clean],
    missed_followup: missedFollowup,
    reminder_date: reminderDate,
    uncertain_fields: uncertainFields,
    should_suggest_reminder: shouldSuggestReminder,
    raw_transcript: clean
  };
}

function buildKannadaPrompt(card) {
  const obsSummary = card.observations.join(', ');
  if (card.uncertain_fields.includes('person_name')) {
    return `Hesarannu '${card.person_name}' antha keltu, sariya? Illa andre hesaru heli. ${obsSummary} log maadide. Reminder haakle? Houdu athava illa heli.`;
  }
  return `${card.person_name} avara ${card.visit_category} (${obsSummary}) log maadide. Health centre athava follow-up reminder haakle? Houdu athava illa heli.`;
}

function renderCardForm(card) {
  state.activeCard = card;
  document.getElementById('field-person_name').value = card.person_name || '';
  document.getElementById('field-visit_category').value = card.visit_category || 'general_followup';
  document.getElementById('field-observations').value = (card.observations || []).join(', ');
  document.getElementById('field-reminder_date').value = card.reminder_date || getTomorrowISO();
  document.getElementById('field-missed_followup').checked = Boolean(card.missed_followup);
  document.getElementById('field-set-reminder').checked = Boolean(card.should_suggest_reminder);

  ['person_name', 'visit_category', 'observations', 'reminder_date', 'missed_followup'].forEach((fname) => {
    const wrap = document.getElementById(`field-wrap-${fname}`);
    if (wrap) {
      wrap.classList.toggle('uncertain', (card.uncertain_fields || []).includes(fname));
    }
  });

  const promptText = buildKannadaPrompt(card);
  document.getElementById('readback-text').textContent = promptText;
  document.getElementById('card-status-pill').textContent =
    card.uncertain_fields.length ? 'Check Highlighted Field' : 'Confirm to Save';

  setPipelineState('Confirm to Save', 'Review the card or reply houdu / illa / edit.');
  switchScreen('card');
  speakKannada(promptText);
}

function collectCardFromForm() {
  const personName = document.getElementById('field-person_name').value.trim() || 'Unknown';
  const visitCategory = document.getElementById('field-visit_category').value;
  const obsRaw = document.getElementById('field-observations').value;
  const observations = obsRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const reminderDate = document.getElementById('field-reminder_date').value || getTomorrowISO();
  const missedFollowup = document.getElementById('field-missed_followup').checked;
  const setReminder = document.getElementById('field-set-reminder').checked;

  return {
    person_name: personName,
    visit_category: visitCategory,
    observations: observations.length ? observations : ['Visit recorded'],
    missed_followup: missedFollowup,
    reminder_date: reminderDate,
    set_reminder: setReminder
  };
}

function saveConfirmedCard(overrideSetReminder = null) {
  if (!state.activeCard) return;
  const formData = collectCardFromForm();
  const createReminder = overrideSetReminder !== null ? overrideSetReminder : formData.set_reminder;

  const logEntry = {
    id: `log-${Date.now()}`,
    created_at: new Date().toISOString(),
    person_name: formData.person_name,
    visit_category: formData.visit_category,
    observations: formData.observations,
    missed_followup: formData.missed_followup,
    reminder_date: createReminder ? formData.reminder_date : null,
    sync_status: navigator.onLine ? 'synced' : 'pending_sync'
  };

  state.logs.unshift(logEntry);
  saveJSON(STORAGE_KEYS.LOGS, state.logs);

  if (createReminder) {
    state.reminders.unshift({
      id: `rem-${Date.now()}`,
      person_name: formData.person_name,
      visit_category: formData.visit_category,
      reason: formData.observations.join(', '),
      reminder_date: formData.reminder_date || getTomorrowISO(),
      status: 'due',
      source: 'voice-log'
    });
    saveJSON(STORAGE_KEYS.REMINDERS, state.reminders);
  }

  state.consecutiveSpeechFailures = 0;
  state.activeCard = null;
  document.getElementById('readback-text').textContent = 'Save aayitu. Log saved.';
  setPipelineState('Saved', 'Visit log saved. Speak again anytime from Home.');
  speakKannada('Save aayitu.');
  renderAll();
  switchScreen('home');
}

function handleReplyCommand(rawReply) {
  const text = rawReply.trim().toLowerCase();
  if (!text) return;

  if (/^(houdu|yes|hAvdu|haudu|ok|sari|confirm)/i.test(text)) {
    document.getElementById('field-set-reminder').checked = true;
    saveConfirmedCard(true);
    return;
  }

  if (/^(illa|no|beda|cancel)/i.test(text)) {
    document.getElementById('field-set-reminder').checked = false;
    saveConfirmedCard(false);
    return;
  }

  if (/edit|badal|change/i.test(text)) {
    if (/name|hesaru/i.test(text)) {
      document.getElementById('field-person_name').focus();
      speakKannada('Hesaru heli.');
    } else if (/date|dinanka/i.test(text)) {
      document.getElementById('field-reminder_date').focus();
      speakKannada('Reminder dinanka heli.');
    } else {
      document.getElementById('field-observations').focus();
      speakKannada('Yav field badalaayisabeku heli.');
    }
    setPipelineState('Editing', 'Update the highlighted field and tap Confirm & Save Log.');
    return;
  }

  // If user spoke a replacement name directly
  document.getElementById('field-person_name').value = rawReply.trim();
  const updated = collectCardFromForm();
  updated.uncertain_fields = [];
  renderCardForm({ ...state.activeCard, ...updated, uncertain_fields: [] });
}

function handleSpeechFailure(reasonText, partialTranscript = '') {
  state.consecutiveSpeechFailures += 1;

  if (state.consecutiveSpeechFailures >= 2) {
    const draft = {
      id: `draft-${Date.now()}`,
      created_at: new Date().toISOString(),
      raw_text: partialTranscript || `[Speech failed: ${reasonText}]`,
      reason: 'Two consecutive speech failures — Review later',
      status: 'unconfirmed'
    };
    state.drafts.unshift(draft);
    saveJSON(STORAGE_KEYS.DRAFTS, state.drafts);
    state.consecutiveSpeechFailures = 0;

    setPipelineState('Review later', 'Saved as unconfirmed draft after two failed speech attempts.');
    speakKannada('Review later. Draft alli save maadide.');
    renderAll();
    switchScreen('drafts');
    return;
  }

  setPipelineState(
    'Retry Needed',
    `${reasonText} Speak closer to the mic and try once more (attempt 1 of 2).`
  );
  speakKannada('Dayavittu mic hatira bandu mattondu sala heli.');
}

function startKannadaRecognition(onResultCallback, onErrorCallback) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    onErrorCallback('Browser speech recognition unavailable; use the text box below.');
    return;
  }

  const rec = new SpeechRec();
  rec.lang = 'kn-IN';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  state.recognition = rec;
  state.isListening = true;

  const speakBtn = document.getElementById('speak-log-btn');
  const stopBtn = document.getElementById('stop-listen-btn');
  speakBtn.classList.add('listening');
  stopBtn.disabled = false;
  setPipelineState('Listening', 'Listening in Kannada (kn-IN)...');

  let finalText = '';
  rec.onresult = (event) => {
    finalText = event.results?.[0]?.[0]?.transcript || '';
  };

  rec.onerror = (event) => {
    state.isListening = false;
    speakBtn.classList.remove('listening');
    stopBtn.disabled = true;
    onErrorCallback(event.error || 'Noisy or unclear audio', finalText);
  };

  rec.onend = () => {
    state.isListening = false;
    speakBtn.classList.remove('listening');
    stopBtn.disabled = true;
    if (finalText.trim()) {
      onResultCallback(finalText.trim());
    } else {
      onErrorCallback('Quiet or cut-off audio', '');
    }
  };

  rec.start();
}

function updateReminderStatus(remId, action) {
  const rem = state.reminders.find((r) => r.id === remId);
  if (!rem) return;
  if (action === 'done') {
    rem.status = 'done';
    speakKannada(`${rem.person_name} reminder done.`);
  } else if (action === 'snooze') {
    rem.reminder_date = getTomorrowISO();
    rem.status = 'due';
    speakKannada(`${rem.person_name} reminder nalege snooze maadide.`);
  }
  saveJSON(STORAGE_KEYS.REMINDERS, state.reminders);
  renderAll();
}

function renderAll() {
  const activeReminders = state.reminders.filter((r) => r.status !== 'done');
  document.getElementById('rem-count').textContent = String(activeReminders.length);
  document.getElementById('draft-count').textContent = String(state.drafts.length);
  document.getElementById('logs-count-label').textContent = `${state.logs.length} saved`;

  // Home reminders
  const homeRemList = document.getElementById('home-reminders-list');
  homeRemList.innerHTML = activeReminders.length
    ? activeReminders
        .map(
          (r) => `
        <li class="item-card">
          <div class="item-top">
            <span>${escapeHTML(r.person_name)} (${escapeHTML(r.reminder_date)})</span>
            <span class="tag ${r.status === 'missed' ? 'urgent' : ''}">${escapeHTML(r.status)}</span>
          </div>
          <div class="muted">${escapeHTML(r.reason)}</div>
        </li>`
        )
        .join('')
    : '<li class="muted">No pending follow-ups right now.</li>';

  // Home logs
  const homeLogsList = document.getElementById('home-logs-list');
  homeLogsList.innerHTML = state.logs.length
    ? state.logs
        .map(
          (l) => `
        <li class="item-card">
          <div class="item-top">
            <span>${escapeHTML(l.person_name)} — <span class="tag">${escapeHTML(l.visit_category)}</span></span>
            <span class="tag">${escapeHTML(l.sync_status)}</span>
          </div>
          <div class="muted">${escapeHTML(l.observations.join(', '))}</div>
        </li>`
        )
        .join('')
    : '<li class="muted">No logs saved yet today.</li>';

  // Reminders tab
  const remList = document.getElementById('reminders-list');
  remList.innerHTML = state.reminders.length
    ? state.reminders
        .map(
          (r) => `
        <li class="item-card">
          <div class="item-top">
            <span>${escapeHTML(r.person_name)} · Due ${escapeHTML(r.reminder_date)}</span>
            <span class="tag ${r.status === 'missed' ? 'urgent' : ''}">${escapeHTML(r.status)}</span>
          </div>
          <div class="muted">${escapeHTML(r.reason)}</div>
          ${
            r.status !== 'done'
              ? `<div class="inline-actions">
                  <button type="button" class="btn-success" onclick="updateReminderStatus('${r.id}', 'done')">Done</button>
                  <button type="button" class="btn-secondary" onclick="updateReminderStatus('${r.id}', 'snooze')">Snooze tomorrow</button>
                </div>`
              : ''
          }
        </li>`
        )
        .join('')
    : '<li class="muted">No reminders available.</li>';

  // Drafts tab
  const draftsList = document.getElementById('drafts-list');
  draftsList.innerHTML = state.drafts.length
    ? state.drafts
        .map(
          (d) => `
        <li class="item-card">
          <div class="item-top">
            <span>Review later</span>
            <span class="tag draft">unconfirmed</span>
          </div>
          <p>${escapeHTML(d.raw_text)}</p>
          <div class="muted">${escapeHTML(d.reason)}</div>
          <div class="inline-actions">
            <button type="button" class="btn-primary" onclick="promoteDraftToCard('${d.id}')">Open &amp; Structure</button>
          </div>
        </li>`
        )
        .join('')
    : '<li class="muted">No unconfirmed drafts.</li>';
}

function promoteDraftToCard(draftId) {
  const idx = state.drafts.findIndex((d) => d.id === draftId);
  if (idx === -1) return;
  const draft = state.drafts[idx];
  state.drafts.splice(idx, 1);
  saveJSON(STORAGE_KEYS.DRAFTS, state.drafts);
  renderAll();
  const extracted = extractVisitFromSpeech(draft.raw_text);
  renderCardForm(extracted);
}

function escapeHTML(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

// Event bindings
document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchScreen(btn.dataset.screen));
});

document.querySelectorAll('.chip-btn').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.getElementById('manual-speech-input').value = chip.dataset.sample;
  });
});

document.getElementById('process-text-btn').addEventListener('click', () => {
  const text = document.getElementById('manual-speech-input').value.trim();
  if (!text) {
    handleSpeechFailure('Empty speech input');
    return;
  }
  setPipelineState('Extracting', 'Structuring visit observations and follow-up details...');
  const extracted = extractVisitFromSpeech(text);
  renderCardForm(extracted);
});

document.getElementById('sim-fail-btn').addEventListener('click', () => {
  const samplePartial = document.getElementById('manual-speech-input').value.trim();
  handleSpeechFailure('Simulated noisy/unclear Kannada audio', samplePartial);
});

document.getElementById('speak-log-btn').addEventListener('click', () => {
  startKannadaRecognition(
    (transcript) => {
      document.getElementById('manual-speech-input').value = transcript;
      setPipelineState('Extracting', 'Structuring spoken Kannada log...');
      const extracted = extractVisitFromSpeech(transcript);
      renderCardForm(extracted);
    },
    (errMsg, partial) => handleSpeechFailure(errMsg, partial)
  );
});

document.getElementById('stop-listen-btn').addEventListener('click', () => {
  if (state.recognition && state.isListening) {
    state.recognition.stop();
  }
});

document.getElementById('apply-reply-btn').addEventListener('click', () => {
  const val = document.getElementById('reply-input').value;
  document.getElementById('reply-input').value = '';
  handleReplyCommand(val);
});

document.getElementById('listen-confirm-btn').addEventListener('click', () => {
  startKannadaRecognition(
    (transcript) => {
      document.getElementById('reply-input').value = transcript;
      handleReplyCommand(transcript);
    },
    (errMsg, partial) => handleSpeechFailure(errMsg, partial)
  );
});

document.getElementById('confirm-save-btn').addEventListener('click', () => saveConfirmedCard());
document.getElementById('read-card-again-btn').addEventListener('click', () => {
  if (state.activeCard) speakKannada(buildKannadaPrompt(state.activeCard));
});
document.getElementById('discard-card-btn').addEventListener('click', () => {
  state.activeCard = null;
  setPipelineState('Idle', 'Cleared active visit card.');
  switchScreen('home');
});

document.getElementById('home-read-rem-btn').addEventListener('click', () => {
  const active = state.reminders.filter((r) => r.status !== 'done');
  if (!active.length) {
    speakKannada('Yaava follow-up reminder illa.');
    return;
  }
  const summary = active.map((r) => `${r.person_name}, ${r.status}, ${r.reason}`).join('. ');
  speakKannada(summary);
});

document.getElementById('read-all-reminders-btn').addEventListener('click', () => {
  document.getElementById('home-read-rem-btn').click();
});

document.getElementById('voice-rem-cmd-btn').addEventListener('click', () => {
  startKannadaRecognition(
    (transcript) => {
      const firstActive = state.reminders.find((r) => r.status !== 'done');
      if (!firstActive) return;
      if (/done|mugitu|aayitu/i.test(transcript)) {
        updateReminderStatus(firstActive.id, 'done');
      } else if (/snooze|nale|tomorrow/i.test(transcript)) {
        updateReminderStatus(firstActive.id, 'snooze');
      }
    },
    (errMsg, partial) => handleSpeechFailure(errMsg, partial)
  );
});

document.getElementById('clear-drafts-btn').addEventListener('click', () => {
  state.drafts = [];
  saveJSON(STORAGE_KEYS.DRAFTS, state.drafts);
  renderAll();
});

window.updateReminderStatus = updateReminderStatus;
window.promoteDraftToCard = promoteDraftToCard;

renderAll();
