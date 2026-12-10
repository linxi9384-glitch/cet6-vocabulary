import { blankExam, examChoices, examExplanationGroup, examFirst, examPositionCount, examQuestionCount, examSectionsFor, gradeExam, validExamContent, writtenLimit } from './exams.mjs';
import { examAudioPlayer, mountExamAudio } from './exam-audio.mjs';
import { listeningGroups } from './exam-audio-data.mjs';
import { showExamExplanation } from './exam-explanation.mjs';

const writingPosition = examQuestionCount + 1;
const resultLabel = { correct: '答对', wrong: '答错', skipped: '未作答', answered: '已作答' };
const wordCount = text => text.trim().split(/\s+/u).filter(Boolean).length;

function questionGroup(number) {
  if (number <= 25) return listeningGroups.find(group => number <= group.last);
  if (number >= 36 && number <= examQuestionCount) return examExplanationGroup(number);
  return { first: number, last: number };
}

export function mountExamPractice(root, paper, state, { html, icon, persist, confirm, showDialog }, topic) {
  const available = examSectionsFor(paper);
  const sections = topic ? [topic] : available;
  const first = topic?.first ?? examFirst(paper);
  const last = topic?.last ?? examPositionCount;
  const objectiveCount = Math.max(0, Math.min(last, examQuestionCount) - first + 1);
  const storage = topic ? (state.examTopics ??= {}) : (state.exams ??= {});
  const runKey = topic ? paper.id + ':' + topic.id : paper.id;
  const submitLabel = topic ? '核对本题型' : '交卷核对';
  const restartLabel = topic ? '重做本题型' : '重做本套';
  let run = storage[runKey] ?? blankExam(paper);
  let position = run.position ?? first;
  let content;
  let materialKey;
  let displayedPosition;
  let optionClickTimer;
  let pendingOption;
  const lifecycle = new AbortController();

  root.innerHTML = `<div class="exam-practice">
    <a class="back" href="${topic ? '#topics/' + topic.id : '#exams'}">${icon('arrow-left')} ${topic ? '返回' + topic.title + '专题' : '返回真题目录'}</a>
    <header class="section-head exam-practice-head">
      <h1>${html(paper.title)}</h1>
      <a class="button" href="#exams/${paper.id}${topic ? '' : '/scan'}">${icon('file-text')} ${topic ? '整套试卷' : '试卷原页'}</a>
    </header>
    <div class="exam-practice-loading"></div>
    <div class="exam-practice-body" hidden>
      <div class="exam-practice-top">
        ${topic ? `<h2 class="exam-topic-title">${topic.title}专题</h2>` : `<nav class="exam-practice-sections" aria-label="题型">${sections.map(({ title, first }) =>
          `<button class="button exam-practice-section" type="button" data-exam-practice-go="${first}">${title}</button>`
        ).join('')}</nav>`}
        ${!topic && first > 1 ? `<p class="muted">原卷从选词填空开始 · <a class="exam-text-link" href="#topics/listening">查看听力专题</a></p>` : ''}
        <div class="exam-practice-progress" aria-live="polite" ${objectiveCount ? '' : 'hidden'}></div>
      </div>
      <details class="exam-practice-overview" ${objectiveCount ? '' : 'hidden'}>
        <summary>答题卡</summary>
        <div class="exam-practice-overview-body">${sections.filter(section => section.first <= examQuestionCount).map(({ title, first, last }) =>
          `<div class="exam-practice-number-group"><h3>${title}</h3><div class="exam-practice-numbers">
            ${Array.from({ length: last - first + 1 }, (_, index) => first + index).map(number =>
              `<button class="exam-practice-number" type="button" data-exam-practice-go="${number}" aria-label="第 ${number} 题">${number}</button>`
            ).join('')}</div></div>`
        ).join('')}</div>
      </details>
      ${first === 1 ? examAudioPlayer(paper, { html, icon }, true) : ''}
      <div class="exam-practice-layout">
        <section class="exam-practice-material" aria-labelledby="exam-practice-material-title" hidden></section>
        <div class="exam-practice-current">
          <section class="exam-practice-question" aria-labelledby="exam-practice-question-title"></section>
          <footer class="exam-practice-footer">
            <button class="button" type="button" data-exam-practice-action="previous">${icon('chevron-left')} <span>上一题</span></button>
            <button class="button" type="button" data-exam-practice-action="next"><span>下一题</span> ${icon('chevron-right')}</button>
            <button class="button primary" type="button" data-exam-practice-action="submit">${icon('check')} ${submitLabel}</button>
            <button class="button" type="button" data-exam-practice-action="restart" hidden>${icon('rotate-ccw')} ${restartLabel}</button>
          </footer>
        </div>
      </div>
    </div>
  </div>`;

  const work = root.querySelector('.exam-practice');
  const loading = work.querySelector('.exam-practice-loading');
  const body = work.querySelector('.exam-practice-body');
  const progress = work.querySelector('.exam-practice-progress');
  const overview = work.querySelector('.exam-practice-overview');
  const numbers = work.querySelectorAll('.exam-practice-number');
  const sectionButtons = work.querySelectorAll('.exam-practice-section');
  const listeningAudio = mountExamAudio(work, paper, {
    onSegment({ first, last }) {
      if (position < first || position > last) goTo(first, false);
    },
  });
  const layout = work.querySelector('.exam-practice-layout');
  const material = work.querySelector('.exam-practice-material');
  const question = work.querySelector('.exam-practice-question');
  const previous = work.querySelector('[data-exam-practice-action="previous"]');
  const next = work.querySelector('[data-exam-practice-action="next"]');
  const submit = work.querySelector('[data-exam-practice-action="submit"]');
  const restart = work.querySelector('[data-exam-practice-action="restart"]');
  const currentSection = () => sections.find(({ last }) => position <= last);
  const answeredCount = () => Object.keys(run.answers).length;
  const correctChoice = number => paper.key[number - 1];

  function save() {
    run.position = position;
    storage[runKey] = run;
    persist();
  }

  function questionResult(number) {
    const answer = run.answers[number];
    if (!answer) return 'skipped';
    if (!run.submitted) return 'answered';
    return answer === correctChoice(number) ? 'correct' : 'wrong';
  }

  function updateNumber(button, number) {
    const result = questionResult(number);
    button.dataset.result = result;
    button.setAttribute('aria-description', resultLabel[result]);
    button.title = resultLabel[result];
  }

  function updateProgress() {
    if (!objectiveCount) return;
    if (run.submitted) {
      const tally = gradeExam(paper, run, first, last);
      progress.innerHTML = `<div class="result-metrics" aria-label="客观题结果">${Object.entries(tally).map(([result, count]) =>
        `<span class="${result}"><strong>${count}</strong> ${resultLabel[result]}</span>`
      ).join('')}</div>`;
    } else {
      progress.textContent = `已作答 ${answeredCount()} / ${objectiveCount} 题`;
    }
  }

  function clozeParagraph(paragraph) {
    return paragraph.split(/(\[(?:2[6-9]|3[0-5])\])/g).map((part, index) => {
      if (!(index % 2)) return html(part);
      const number = part.slice(1, -1);
      return `<button class="exam-practice-blank" type="button" data-exam-practice-go="${number}" aria-label="第 ${number} 空">${number}</button>`;
    }).join('');
  }

  function updateMaterial() {
    const key = position < 26 || position > examQuestionCount ? '' :
      position <= 35 ? 'cloze' : position <= 45 ? 'matching' : position <= 50 ? 'reading-1' : 'reading-2';
    if (key !== materialKey) {
      materialKey = key;
      material.hidden = !key;
      layout.classList.toggle('exam-practice-layout--split', Boolean(key));
      let title;
      let paragraphs;
      if (key === 'cloze') {
        title = '选词填空原文';
        paragraphs = content.cloze.paragraphs.map(clozeParagraph);
      } else if (key === 'matching') {
        title = content.matching.title;
        paragraphs = content.matching.paragraphs.map((text, index) =>
          `<strong class="exam-practice-paragraph-letter">${examChoices(36, paper)[index]}</strong> ${html(text)}`);
      } else if (key) {
        const firstPassage = key === 'reading-1';
        title = firstPassage ? '第 1 篇' : '第 2 篇';
        paragraphs = content.reading[firstPassage ? 0 : 1].paragraphs.map(html);
      }
      material.innerHTML = key ? `<h2 class="exam-practice-material-title" id="exam-practice-material-title"
        ${key === 'matching' ? 'lang="en" data-lookup-text' : ''}>${html(title)}</h2>
        <div class="exam-practice-scroll" tabindex="0" role="region" aria-labelledby="exam-practice-material-title">
          <div class="exam-practice-passage" lang="en">${paragraphs.map(text =>
            `<p class="exam-practice-paragraph" data-lookup-text>${text}</p>`).join('')}</div>
        </div>` : '';
    }
    if (key === 'cloze') updateBlanks(true);
  }

  function updateBlanks(reveal) {
    if (materialKey !== 'cloze') return;
    for (const blank of material.querySelectorAll('.exam-practice-blank')) {
      const number = Number(blank.dataset.examPracticeGo);
      updateNumber(blank, number);
      if (number !== position) {
        blank.removeAttribute('aria-current');
        continue;
      }
      blank.setAttribute('aria-current', 'step');
      if (!reveal) continue;
      const scroll = blank.closest('.exam-practice-scroll');
      const area = scroll.getBoundingClientRect();
      const bounds = blank.getBoundingClientRect();
      if (bounds.top < area.top) scroll.scrollTop += bounds.top - area.top;
      else if (bounds.bottom > area.bottom) scroll.scrollTop += bounds.bottom - area.bottom;
    }
  }

  function renderChoices(number, options, compact) {
    const selected = run.answers[number];
    const letters = examChoices(number, paper);
    return `<fieldset class="exam-practice-choices${compact ? ' exam-practice-choices--compact' : ''}" aria-labelledby="exam-practice-item-${number}">
      ${options.map((text, index) => {
        const letter = letters[index];
        const result = run.submitted && (letter === correctChoice(number) ? 'correct' : letter === selected ? 'wrong' : '');
        const textId = `exam-choice-${number}-${letter}`;
        return `<div class="exam-practice-option"${result ? ` data-result="${result}"` : ''}>
          <label class="exam-practice-pick">
            <input type="radio" name="exam-practice-answer-${number}" value="${letter}" ${selected === letter ? 'checked' : ''}
              ${run.submitted ? 'disabled' : ''} ${text ? `aria-labelledby="${textId}"` : `aria-label="段落 ${letter}"`}>
            <span class="exam-practice-letter">${letter}</span>
          </label>
          ${text ? `<span class="exam-practice-option-text" id="${textId}" lang="en" data-lookup-text>${html(text)}</span>` : ''}
        </div>`;
      }).join('')}
    </fieldset>`;
  }

  function renderWritten(section) {
    const writing = position === writingPosition;
    const field = writing ? 'writing' : 'translation';
    const prompt = writing
      ? `<p class="exam-practice-prompt" lang="en" data-lookup-text>${html(content.writing)}</p>`
      : content.translation.map(text => `<p class="exam-practice-prompt" lang="zh-CN">${html(text)}</p>`).join('');
    question.innerHTML = `<div class="exam-practice-question-head">
      <h2 class="exam-practice-heading" id="exam-practice-question-title" tabindex="-1">${section.title}</h2>
      ${explanationButton()}
    </div>
      <div class="exam-practice-written-prompt">${prompt}</div>
      <div class="exam-practice-written">
        <label for="exam-practice-draft">${section.title}草稿</label>
        <textarea class="exam-practice-draft" id="exam-practice-draft" data-exam-practice-written="${field}"
          lang="en" maxlength="${writtenLimit}" autocomplete="off" autocorrect="off" autocapitalize="off"
          spellcheck="false" ${run.submitted ? 'readonly' : ''}>
${html(run[field])}</textarea>
        <p class="exam-practice-count muted">${wordCount(run[field])} 词</p>
      </div>`;
  }

  function explanationButton() {
    return `<button type="button" class="button exam-explanation-button" data-exam-practice-action="explanation">${icon('file-search')} 解析</button>`;
  }

  function renderObjective(number, grouped) {
    let options;
    let prompt;
    if (number <= 25) {
      options = content.listening[number - 1];
    } else if (number <= 35) {
      options = content.cloze.options;
    } else if (number <= 45) {
      options = content.matching.paragraphs.map(() => '');
      prompt = content.matching.prompts[number - 36];
    } else {
      const offset = number - 46;
      ({ prompt, options } = content.reading[Math.floor(offset / 5)].questions[offset % 5]);
    }
    const result = questionResult(number);
    const selected = run.answers[number];
    const oldChoice = !run.submitted && selected && !examChoices(number, paper).includes(selected);
    const heading = grouped ? 'h3' : 'h2';
    return `<div class="exam-practice-question-head">
      <${heading} class="exam-practice-heading" id="exam-practice-item-${number}" tabindex="-1">第 ${number} 题</${heading}>
      <div class="exam-practice-question-actions">${grouped ? '' : explanationButton()}
        <button class="square exam-practice-clear" type="button" data-exam-practice-action="clear"
          aria-label="清除第 ${number} 题作答" title="清除作答" ${run.submitted || !selected ? 'hidden' : ''}>${icon('x')}</button>
      </div>
    </div>
    ${prompt ? `<p class="exam-practice-prompt" lang="en" data-lookup-text>${html(prompt)}</p>` : ''}
    ${run.submitted ? `<div class="exam-practice-review">
      <span class="result-tag ${result}">${resultLabel[result]}</span>
      <span>你的作答 <strong>${selected ?? '无'}</strong></span>
      <span>正确答案 <strong>${correctChoice(number)}</strong></span>
    </div>` : ''}
    ${oldChoice ? `<p class="muted exam-practice-invalid">旧记录选择了 ${html(selected)}，原卷没有这个选项。</p>` : ''}
    ${renderChoices(number, options, number >= 26 && number <= 45)}`;
  }

  const questionItem = number => question.querySelector(`[data-exam-question="${number}"]`);

  function renderQuestions(group) {
    const grouped = group.first !== group.last;
    const items = Array.from({ length: group.last - group.first + 1 }, (_, index) => {
      const number = group.first + index;
      return `<div class="exam-practice-item" data-exam-question="${number}">${renderObjective(number, grouped)}</div>`;
    }).join('');
    if (grouped) {
      question.setAttribute('aria-labelledby', 'exam-practice-question-title');
      question.innerHTML = `<div class="exam-practice-question-head">
        <h2 class="exam-practice-group-title" id="exam-practice-question-title">${group.title}
          <small>${group.first}–${group.last} 题</small></h2>
        ${explanationButton()}
      </div>
      <div class="exam-practice-questions" tabindex="0" role="region" aria-label="第 ${group.first} 至 ${group.last} 题答题区">${items}</div>`;
    } else {
      question.setAttribute('aria-labelledby', `exam-practice-item-${position}`);
      question.innerHTML = items;
    }
  }

  function updateCurrentNumber() {
    for (const button of numbers) {
      if (Number(button.dataset.examPracticeGo) === position) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    }
  }

  function renderPosition(force = false) {
    const section = currentSection();
    for (const button of sectionButtons) {
      if (Number(button.dataset.examPracticeGo) === section.first) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    updateCurrentNumber();
    listeningAudio?.setVisible(section.first === 1);
    updateMaterial();
    const group = questionGroup(position);
    if (force || displayedPosition !== group.first) {
      displayedPosition = group.first;
      if (position <= examQuestionCount) renderQuestions(group);
      else {
        question.setAttribute('aria-labelledby', 'exam-practice-question-title');
        renderWritten(section);
      }
    }
    const grouped = group.first !== group.last;
    previous.querySelector('span').textContent = grouped ? '上一组' : '上一题';
    next.querySelector('span').textContent = grouped ? '下一组' : '下一题';
    previous.disabled = group.first === first;
    next.disabled = group.last === last;
    previous.hidden = next.hidden = first === last;
    submit.hidden = run.submitted || !objectiveCount;
    restart.hidden = !run.submitted || !objectiveCount;
  }

  function refreshRun() {
    updateProgress();
    for (const button of numbers) updateNumber(button, Number(button.dataset.examPracticeGo));
    renderPosition(true);
    revealQuestion();
  }

  function revealQuestion(focus = false) {
    const heading = questionItem(position)?.querySelector('h2, h3') ?? question.querySelector('.exam-practice-heading');
    const area = heading.closest('.exam-practice-questions');
    if (area) {
      area.scrollTop += heading.getBoundingClientRect().top - area.getBoundingClientRect().top - 8;
    }
    if (focus) {
      question.scrollIntoView({ block: 'nearest' });
      heading.focus({ preventScroll: true });
    }
  }

  function goTo(number, focus = true) {
    if (!content || number < first || number > last) return;
    if (position !== number) {
      position = number;
      save();
      renderPosition();
    }
    revealQuestion(focus);
  }

  function updateAnswer(item, value) {
    const number = Number(item.dataset.examQuestion);
    position = number;
    if (value) run.answers[number] = value;
    else delete run.answers[number];
    save();
    updateProgress();
    updateCurrentNumber();
    updateNumber(numbers[number - first], number);
    updateBlanks(false);
    item.querySelector('.exam-practice-invalid')?.remove();
    item.querySelector('.exam-practice-clear').hidden = !value;
  }

  async function loadContent(focus = false) {
    loading.innerHTML = '<p class="muted" role="status">正在加载试卷…</p>';
    try {
      const response = await fetch(`./exam-data/${paper.id}.json`, { signal: lifecycle.signal });
      if (!response.ok) throw new Error('Exam content unavailable');
      const data = await response.json();
      if (!validExamContent(paper, data)) throw new Error('Invalid exam content');
      if (lifecycle.signal.aborted) return;
      content = data;
      loading.hidden = true;
      body.hidden = false;
      refreshRun();
      if (focus) revealQuestion(true);
    } catch {
      if (lifecycle.signal.aborted) return;
      loading.innerHTML = `<p class="muted" role="status">无法加载在线试卷。</p>
        <button class="button" type="button" data-exam-practice-action="retry">${icon('rotate-ccw')} 重新加载</button>`;
    }
  }

  work.addEventListener('change', event => {
    const target = event.target;
    const item = target.closest('[data-exam-question]');
    if (!run.submitted && item && target.type === 'radio' && target.checked) {
      updateAnswer(item, target.value);
    }
  });

  work.addEventListener('input', event => {
    const field = event.target.dataset.examPracticeWritten;
    if (!field || run.submitted) return;
    run[field] = event.target.value.slice(0, writtenLimit);
    save();
    question.querySelector('.exam-practice-count').textContent = `${wordCount(run[field])} 词`;
  });

  function takePendingOption() {
    clearTimeout(optionClickTimer);
    const radio = pendingOption;
    pendingOption = null;
    return radio;
  }

  function commitPendingOption() {
    const radio = takePendingOption();
    if (radio?.isConnected && document.getSelection()?.isCollapsed) radio.click();
  }

  const listenerOptions = { signal: lifecycle.signal };
  document.addEventListener('click', event => {
    if (event.detail > 1 && pendingOption?.closest('.exam-practice-option').contains(event.target)) {
      takePendingOption();
    } else {
      commitPendingOption();
    }
  }, { ...listenerOptions, capture: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) commitPendingOption();
  }, listenerOptions);
  window.addEventListener('pagehide', commitPendingOption, listenerOptions);

  work.addEventListener('click', event => {
    const option = event.target.closest('.exam-practice-option');
    if (option && !event.target.closest('.exam-practice-pick')) {
      const radio = option.querySelector('input');
      if (!radio.disabled && event.detail <= 1 && document.getSelection()?.isCollapsed) {
        // Wait for the second click before treating selectable text as an answer.
        pendingOption = radio;
        optionClickTimer = setTimeout(commitPendingOption, 320);
      }
    }
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.examPracticeGo) {
      if (overview.contains(button)) overview.open = false;
      goTo(Number(button.dataset.examPracticeGo));
      return;
    }
    const action = button.dataset.examPracticeAction;
    if (action === 'previous') {
      const group = questionGroup(position);
      const previousPosition = group.first - 1;
      if (previousPosition >= first) goTo(questionGroup(previousPosition).first);
    } else if (action === 'next') goTo(questionGroup(position).last + 1);
    else if (action === 'retry') loadContent(true);
    else if (action === 'explanation') showExamExplanation(paper, content, examExplanationGroup(position), position, { html, icon, showDialog });
    else if (action === 'clear' && !run.submitted) {
      const item = button.closest('[data-exam-question]');
      const checked = item.querySelector('input:checked');
      if (checked) checked.checked = false;
      updateAnswer(item, '');
      (checked ?? item.querySelector('input')).focus({ preventScroll: true });
    } else if (action === 'submit' && !run.submitted) {
      const skipped = objectiveCount - answeredCount();
      confirm(submitLabel, skipped ? `还有 ${skipped} 道客观题未作答。` : '核对客观题答案。', '确认交卷', () => {
        if (lifecycle.signal.aborted) return;
        run.submitted = true;
        save();
        refreshRun();
        revealQuestion(true);
      });
    } else if (action === 'restart' && run.submitted) {
      confirm(restartLabel, topic ? '本题型的作答将被清空。' : '本套试卷的作答和草稿将被清空。', '确认重做', () => {
        if (lifecycle.signal.aborted) return;
        run = blankExam(paper);
        position = first;
        overview.open = false;
        save();
        listeningAudio?.reset();
        refreshRun();
        revealQuestion(true);
      });
    }
  });

  loadContent();
  function unmount() {
    commitPendingOption();
    lifecycle.abort();
    listeningAudio?.destroy();
  }
  unmount.flush = commitPendingOption;
  unmount.updateFromSync = () => {
    const updated = storage[runKey] ?? blankExam(paper);
    const nextPosition = updated.position ?? first;
    const previous = run;
    const textarea = question.querySelector('textarea');
    run = updated;
    if (!content) {
      position = nextPosition;
      return;
    }
    if (nextPosition !== position || updated.submitted !== previous.submitted) {
      position = nextPosition;
      refreshRun();
      return;
    }
    updateProgress();
    for (const button of numbers) updateNumber(button, Number(button.dataset.examPracticeGo));
    for (const item of question.querySelectorAll('[data-exam-question]')) {
      const number = Number(item.dataset.examQuestion);
      if (updated.answers[number] !== previous.answers[number]) {
        const focused = item.contains(document.activeElement) ? document.activeElement : null;
        const group = questionGroup(number);
        item.innerHTML = renderObjective(number, group.first !== group.last);
        if (focused?.type === 'radio') {
          item.querySelector(`input[value="${focused.value}"]`)?.focus({ preventScroll: true });
        } else if (focused) item.querySelector('.exam-practice-heading').focus({ preventScroll: true });
      }
    }
    if (textarea) {
      const text = updated[textarea.dataset.examPracticeWritten];
      if (textarea.value !== text) {
        textarea.value = text;
        question.querySelector('.exam-practice-count').textContent = `${wordCount(text)} 词`;
      }
    }
  };
  return unmount;
}
