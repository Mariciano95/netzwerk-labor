/* =========================================================================
   Netzwerk Labor · Netzwerk-Simulator: Geführter Lab-Runner (Lernmodus)
   Szenario, Aufgaben-Checkliste, Live-Auswertung & progressive Hinweise
   ========================================================================= */
import { icon } from '../icons.js';
import { LAB_TOPICS } from './meta.js';

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

function difficultyClass(diff) {
  const d = String(diff || '').toLowerCase();
  if (d.includes('einstieg')) return 'diff-einstieg';
  if (d.includes('mittel')) return 'diff-mittel';
  return 'diff-pruefungsnah';
}

function normalizeSavedProgress(savedProgress) {
  if (!savedProgress) return { solved: false, bestScore: 0, solvedAt: null };
  if (typeof savedProgress === 'boolean') {
    return { solved: savedProgress, bestScore: savedProgress ? 100 : 0, solvedAt: null };
  }
  if (typeof savedProgress === 'object') {
    const best = Number.isFinite(Number(savedProgress.bestScore))
      ? Number(savedProgress.bestScore)
      : Number.isFinite(Number(savedProgress.score))
        ? Number(savedProgress.score)
        : 0;
    return {
      solved: Boolean(savedProgress.solved),
      bestScore: Math.max(0, best),
      solvedAt: typeof savedProgress.solvedAt === 'string' ? savedProgress.solvedAt : null,
    };
  }
  return { solved: false, bestScore: 0, solvedAt: null };
}

/**
 * Erstellt das Geführte-Lab-Panel für den rechten Inspektor-Tab.
 * @param {HTMLElement} containerEl
 * @param {{
 *   onEvaluate?: () => void,
 *   onResetLab?: () => void,
 *   onSelectDevice?: (deviceId: string) => void,
 *   onExitLab?: () => void
 * }} [callbacks]
 */
export function createLabPanel(
  containerEl,
  { onEvaluate, onResetLab, onSelectDevice, onExitLab } = {},
) {
  let currentLab = null;
  let currentSaved = normalizeSavedProgress(null);
  let currentOpts = { nextLab: null, lessonHref: null, lessonTitle: null };
  let lastEval = null;
  let hintIndex = 0;

  function render() {
    if (!containerEl) return;
    if (!currentLab) {
      containerEl.innerHTML =
        '<div class="sim-empty">Kein geführtes Lab aktiv. Wähle ein Lab auf der Simulator-Übersichtsseite aus.</div>';
      return;
    }

    const lab = currentLab;
    const maxPoints = Number(lab.maxPoints) > 0 ? Number(lab.maxPoints) : 100;
    const totalChecks = Array.isArray(lab.checks) ? lab.checks.length : 0;

    // Aktueller Punktestand: Live-Auswertung oder gespeicherter Bestwert
    const hasEval = Boolean(lastEval && (!lastEval.labId || lastEval.labId === lab.id));
    const score = hasEval
      ? Math.max(0, Math.min(maxPoints, Number(lastEval.score) || 0))
      : currentSaved.solved
        ? Math.max(currentSaved.bestScore || maxPoints, 0)
        : Math.max(0, Math.min(maxPoints, currentSaved.bestScore || 0));
    const pct = maxPoints > 0 ? Math.max(0, Math.min(100, Math.round((score / maxPoints) * 100))) : 0;
    const isPassed = hasEval ? Boolean(lastEval.passed) : Boolean(currentSaved.solved);
    const passedCount = hasEval
      ? Number(lastEval.passedCount) || 0
      : isPassed
        ? totalChecks
        : 0;
    const evalTotalCount = hasEval ? Number(lastEval.totalCount) || totalChecks : totalChecks;

    // Loop-Closing CTAs bei bestandenem Lab
    const nextLab = currentOpts?.nextLab || null;
    const nextCtaHtml = `
      <div class="sim-lab-next-cta">
        ${
          nextLab && nextLab.id
            ? `<a class="btn sm go" href="#/sim/lab/${esc(nextLab.id)}" title="${esc(nextLab.title || 'Nächstes Lab')}">Nächstes Lab ${icon('arrowR', 13)}</a>`
            : ''
        }
        <a class="btn sm" href="#/pfad">${icon('path', 13)} Zum Lernpfad</a>
      </div>
    `;

    // Status-Banner (bestanden / Zwischenstand)
    let bannerHtml = '';
    if (hasEval && lastEval.passed) {
      bannerHtml = `
        <div class="sim-lab-banner is-passed" role="status">
          <b>${icon('check', 14)} Lab bestanden! ${score} / ${maxPoints} Punkte</b>
          <span>Alle ${passedCount} von ${evalTotalCount} Prüfungen erfolgreich abgeschlossen.</span>
          ${nextCtaHtml}
        </div>
      `;
    } else if (hasEval && !lastEval.passed) {
      bannerHtml = `
        <div class="sim-lab-banner is-partial" role="status">
          <b>${passedCount} / ${evalTotalCount} Prüfungen bestanden (${score} / ${maxPoints} P)</b>
          <span>Sieh dir die offenen Prüfpunkte unten an und korrigiere die Konfiguration.</span>
        </div>
      `;
    } else if (currentSaved.solved) {
      bannerHtml = `
        <div class="sim-lab-banner is-passed" role="status">
          <b>${icon('check', 14)} Bereits gelöst (${Math.min(maxPoints, Math.max(score, maxPoints))} / ${maxPoints} Punkte)</b>
          <span>Du kannst das Lab jederzeit erneut durchspielen und prüfen.</span>
          ${nextCtaHtml}
        </div>
      `;
    }

    // Beteiligte Geräte für schnellen Sprung in die Konfiguration
    const devices = Array.isArray(lab.startTopology?.devices) ? lab.startTopology.devices : [];
    const devicesHtml = devices.length
      ? `
        <div class="sim-lab-devices" aria-label="Beteiligte Geräte im Lab">
          ${devices
            .map(
              (d) =>
                `<button type="button" class="sim-lab-dev-chip" data-device-id="${esc(d.id)}" title="Gerät ${esc(d.name)} auswählen">${esc(d.name)}</button>`,
            )
            .join('')}
        </div>
      `
      : '';

    // Passende Lektionen (Verknüpfung zurück in die Theorie)
    const relatedLessons = Array.isArray(lab.relatedLessons) ? lab.relatedLessons : [];
    const lessonsHtml = relatedLessons.length
      ? `
        <div class="sim-lab-card">
          <div class="sim-lab-sec-h">Passende Lektionen</div>
          <div class="sim-lab-lessons" aria-label="Passende Lektionen zu diesem Lab">
            ${relatedLessons
              .map((lid) => {
                const href =
                  typeof currentOpts?.lessonHref === 'function'
                    ? currentOpts.lessonHref(lid) || `#/l/${encodeURIComponent(lid)}/1`
                    : `#/l/${encodeURIComponent(lid)}/1`;
                const title =
                  (typeof currentOpts?.lessonTitle === 'function' && currentOpts.lessonTitle(lid)) || lid;
                return `<a class="sim-lab-lesson-chip" href="${esc(href)}" title="Lektion „${esc(title)}“ öffnen">${icon('learn', 12)} <span>${esc(title)}</span></a>`;
              })
              .join('')}
          </div>
        </div>
      `
      : '';

    // Aufgaben-Checkliste
    const tasks = Array.isArray(lab.tasks) ? lab.tasks : [];
    const tasksHtml = tasks.length
      ? `
        <div class="sim-lab-card">
          <div class="sim-lab-sec-h">Aufgaben</div>
          <ol class="sim-lab-tasks">
            ${tasks
              .map(
                (task, idx) => `
                  <li class="sim-lab-task-item">
                    <span class="sim-lab-task-num">${idx + 1}</span>
                    <span>${esc(task)}</span>
                  </li>
                `,
              )
              .join('')}
          </ol>
        </div>
      `
      : '';

    // Prüfergebnisse (nach Auswertung mit Check / X und Detail, davor Kriterien-Vorschau)
    const checkItems = hasEval && Array.isArray(lastEval.checks)
      ? lastEval.checks.map((c) => ({
          id: c.id,
          label: c.label,
          points: Number(c.points) || 0,
          state: c.passed ? 'pass' : 'fail',
          detail: c.detail || '',
        }))
      : (Array.isArray(lab.checks) ? lab.checks : []).map((c) => ({
          id: c.id,
          label: c.label,
          points: Number(c.points) || 0,
          state: 'pending',
          detail: 'Noch nicht geprüft — klicke auf „Lösung prüfen“.',
        }));

    const checksHtml = checkItems.length
      ? `
        <div class="sim-lab-card">
          <div class="sim-lab-sec-h">Prüfergebnisse (${hasEval ? `${passedCount}/${evalTotalCount}` : `0/${evalTotalCount}`})</div>
          <div class="sim-lab-checks">
            ${checkItems
              .map((c) => {
                const cls = c.state === 'pass' ? 'is-pass' : c.state === 'fail' ? 'is-fail' : 'is-pending';
                const checkIcon =
                  c.state === 'pass'
                    ? icon('check', 13)
                    : c.state === 'fail'
                      ? icon('x', 13)
                      : icon('circle', 12);
                return `
                  <div class="sim-lab-check ${cls}" data-check-id="${esc(c.id)}">
                    <span class="sim-lab-check-icon" aria-hidden="true">${checkIcon}</span>
                    <div class="sim-lab-check-body">
                      <div class="sim-lab-check-head">
                        <span class="sim-lab-check-label">${esc(c.label)}</span>
                        <span class="sim-lab-check-pts">+${c.points} P</span>
                      </div>
                      ${c.detail ? `<div class="sim-lab-check-detail">${esc(c.detail)}</div>` : ''}
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      `
      : '';

    // Progressive Hinweise
    const hints = Array.isArray(lab.hints) ? lab.hints : [];
    const shownHints = hints.slice(0, hintIndex);
    const hasMoreHints = hintIndex < hints.length;
    const nextHintNum = Math.min(hints.length, hintIndex + 1);
    const hintsHtml = hints.length
      ? `
        <div class="sim-lab-card sim-lab-hints">
          <div class="sim-lab-sec-h">Hinweise (${hintIndex}/${hints.length})</div>
          ${
            shownHints.length
              ? `
                <div class="sim-lab-hint-list">
                  ${shownHints
                    .map(
                      (h, i) => `
                        <div class="sim-lab-hint-item">
                          <b>Hinweis ${i + 1}:</b> ${esc(h)}
                        </div>
                      `,
                    )
                    .join('')}
                </div>
              `
              : ''
          }
          <button type="button" class="btn sm sim-lab-hint-btn"${hasMoreHints ? '' : ' disabled'}>
            ${
              hasMoreHints
                ? `${icon('bulb', 13)} Hinweis anzeigen (${nextHintNum}/${hints.length})`
                : `Alle Hinweise angezeigt (${hints.length}/${hints.length})`
            }
          </button>
        </div>
      `
      : '';

    containerEl.innerHTML = `
      <div class="sim-lab" data-lab-id="${esc(lab.id)}">
        <div class="sim-lab-top">
          <button type="button" class="btn sm sim-lab-exit" title="Zurück zur Lab-Übersicht">${icon('arrowL', 13)} Alle Labs</button>
          <button type="button" class="btn sm sim-lab-reset" title="Start-Topologie dieses Labs wiederherstellen">${icon('replay', 13)} Zurücksetzen</button>
        </div>

        <div class="sim-lab-head">
          <small class="kicker">${esc(LAB_TOPICS.find((t) => t.id === lab.topic)?.title || '')}</small>
          <h2 class="sim-lab-title">${esc(lab.title)}</h2>
          ${lab.subtitle ? `<p class="sim-lab-subtitle">${esc(lab.subtitle)}</p>` : ''}
          <div class="sim-lab-meta">
            <span class="sim-lab-diff ${esc(difficultyClass(lab.difficulty))}">${esc(lab.difficulty || 'Mittel')}</span>
            ${
              lab.durationMin
                ? `<span class="sim-lab-dur">${icon('clock', 12)} ${esc(lab.durationMin)} Min</span>`
                : ''
            }
          </div>
        </div>

        <div class="sim-lab-score-box">
          <div class="sim-lab-score-row">
            <b>Punktestand</b>
            <span>${score} / ${maxPoints} Punkte</span>
          </div>
          <div class="sim-lab-progress-bar" role="progressbar" aria-valuenow="${score}" aria-valuemin="0" aria-valuemax="${maxPoints}">
            <div class="sim-lab-progress-fill${isPassed ? ' is-pass' : ''}" style="width:${pct}%"></div>
          </div>
          ${bannerHtml}
        </div>

        <div class="sim-lab-card">
          <div class="sim-lab-sec-h">Szenario</div>
          <p class="sim-lab-scenario">${esc(lab.scenario || '')}</p>
          ${devicesHtml}
        </div>

        ${tasksHtml}

        <div class="sim-lab-actions">
          <button type="button" class="btn go sim-lab-eval-btn">Lösung prüfen</button>
        </div>

        ${checksHtml}
        ${hintsHtml}
        ${lessonsHtml}
      </div>
    `;

    bindEvents();
  }

  function bindEvents() {
    const exitBtn = containerEl.querySelector('.sim-lab-exit');
    if (exitBtn) {
      exitBtn.addEventListener('click', () => {
        if (typeof onExitLab === 'function') onExitLab();
      });
    }

    const resetBtn = containerEl.querySelector('.sim-lab-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        lastEval = null;
        if (typeof onResetLab === 'function') onResetLab();
        render();
      });
    }

    const evalBtn = containerEl.querySelector('.sim-lab-eval-btn');
    if (evalBtn) {
      evalBtn.addEventListener('click', () => {
        if (typeof onEvaluate === 'function') onEvaluate();
      });
    }

    const hintBtn = containerEl.querySelector('.sim-lab-hint-btn');
    if (hintBtn) {
      hintBtn.addEventListener('click', () => {
        const total = Array.isArray(currentLab?.hints) ? currentLab.hints.length : 0;
        if (hintIndex < total) {
          hintIndex += 1;
          render();
        }
      });
    }

    containerEl.querySelectorAll('.sim-lab-dev-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const devId = chip.dataset.deviceId;
        if (devId && typeof onSelectDevice === 'function') onSelectDevice(devId);
      });
    });
  }

  return {
    setLab(labDef, savedProgress, opts) {
      const isSameLab = Boolean(currentLab && labDef && currentLab.id === labDef.id);
      currentLab = labDef || null;
      currentSaved = normalizeSavedProgress(savedProgress);
      if (opts && typeof opts === 'object') {
        currentOpts = {
          nextLab: opts.nextLab ?? null,
          lessonHref: opts.lessonHref ?? currentOpts.lessonHref ?? null,
          lessonTitle: opts.lessonTitle ?? currentOpts.lessonTitle ?? null,
        };
      } else if (!isSameLab) {
        currentOpts = { nextLab: null, lessonHref: currentOpts.lessonHref ?? null, lessonTitle: currentOpts.lessonTitle ?? null };
      }
      if (!isSameLab) {
        lastEval = null;
        hintIndex = 0;
      }
      render();
    },
    showEvaluation(evalResult) {
      lastEval = evalResult || null;
      if (evalResult && evalResult.passed) {
        currentSaved = {
          solved: true,
          bestScore: Math.max(currentSaved.bestScore || 0, Number(evalResult.score) || 0),
          solvedAt: currentSaved.solvedAt,
        };
      } else if (evalResult && Number.isFinite(Number(evalResult.score))) {
        currentSaved = {
          ...currentSaved,
          bestScore: Math.max(currentSaved.bestScore || 0, Number(evalResult.score)),
        };
      }
      render();
      // Nach Auswertung Prüfergebnisse sanft ins Blickfeld holen
      const box = containerEl.querySelector('.sim-lab-score-box');
      if (box && typeof box.scrollIntoView === 'function') {
        box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    },
    clear() {
      currentLab = null;
      currentSaved = normalizeSavedProgress(null);
      currentOpts = { nextLab: null, lessonHref: currentOpts.lessonHref ?? null, lessonTitle: currentOpts.lessonTitle ?? null };
      lastEval = null;
      hintIndex = 0;
      render();
    },
  };
}
