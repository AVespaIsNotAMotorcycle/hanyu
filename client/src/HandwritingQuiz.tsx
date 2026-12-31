import { useEffect, useRef, useState } from 'react';
import HanziWriter from 'hanzi-writer';
import {
  displayPinyin,
  isStrokeOrderMistake,
  QUIZ_OPTIONS,
  type CharacterContent,
  type HandwritingResult,
  type WordNote,
} from '@hanyu/shared';
import { partColor } from './partColor';

const MAX_SIZE = 320;
const PADDING = 12;
const SVG = 'http://www.w3.org/2000/svg';

/**
 * Draw a character from memory with hanzi-writer's quiz: each stroke is
 * checked against Make Me a Hanzi's stroke data, in stroke order. Reports
 * misses (and which were stroke-order mistakes), hints, and giving up.
 */
export function HandwritingQuiz({
  character,
  showParts = false,
  onDone,
}: {
  character: Pick<
    CharacterContent,
    '_id' | 'strokes' | 'medians' | 'strokeParts'
  >;
  /** Once finished, color the strokes by the part they belong to. */
  showParts?: boolean;
  onDone: (result: HandwritingResult) => void;
}) {
  const target = useRef<HTMLDivElement>(null);
  const writer = useRef<HanziWriter | null>(null);
  const result = useRef<HandwritingResult>({
    strokes: character.strokes.length,
    misses: 0,
    orderMisses: 0,
    hinted: false,
    revealed: false,
  });
  const nextStroke = useRef(0);
  const [finished, setFinished] = useState(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    const div = target.current!;
    const size = Math.min(div.parentElement!.clientWidth, MAX_SIZE);
    div.style.width = div.style.height = `${size}px`;
    // Ink follows the page's text color, so it shows in dark mode too.
    const ink = getComputedStyle(div).color;
    const finish = () => {
      setFinished(true);
      onDoneRef.current({ ...result.current });
    };

    const hw = HanziWriter.create(div, character._id, {
      width: size,
      height: size,
      padding: PADDING,
      showCharacter: false,
      showOutline: false,
      strokeColor: ink,
      drawingColor: ink,
      highlightColor: '#d97706',
      drawingWidth: 8,
      // “Show answer” draws at twice hanzi-writer's default pace.
      strokeAnimationSpeed: 2,
      delayBetweenStrokes: 500,
      charDataLoader: (_char, onLoad) =>
        onLoad({ strokes: character.strokes, medians: character.medians }),
    });
    writer.current = hw;
    void hw.quiz({
      leniency: 1,
      showHintAfterMisses: QUIZ_OPTIONS.showHintAfterMisses,
      markStrokeCorrectAfterMisses: QUIZ_OPTIONS.markStrokeCorrectAfterMisses,
      onMistake: (stroke) => {
        const r = result.current;
        r.misses++;
        if (
          isStrokeOrderMistake(
            stroke.drawnPath.points,
            character.medians,
            stroke.strokeNum,
          )
        ) {
          r.orderMisses++;
        }
        // hanzi-writer highlights the stroke once this many misses pile up.
        if (stroke.mistakesOnStroke >= QUIZ_OPTIONS.showHintAfterMisses) {
          r.hinted = true;
        }
      },
      onCorrectStroke: (stroke) => {
        nextStroke.current = stroke.strokeNum + 1;
      },
      onComplete: finish,
    });

    return () => {
      hw.cancelQuiz();
      div.replaceChildren();
      writer.current = null;
    };
  }, [character]);

  // hanzi-writer draws every stroke in one color, so the colored character is
  // our own drawing, in the same place, shown instead of its.
  useEffect(() => {
    const { strokes, strokeParts } = character;
    if (!showParts || !finished || !strokeParts?.length) return;
    const div = target.current!;
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'part-strokes');
    svg.setAttribute('viewBox', '0 0 1024 1024');
    svg.style.inset = `${PADDING}px`;
    const size = parseFloat(div.style.width) - 2 * PADDING;
    svg.style.width = svg.style.height = `${size}px`;
    const group = document.createElementNS(SVG, 'g');
    // Make Me a Hanzi's y-axis points up, with the top edge at 900.
    group.setAttribute('transform', 'translate(0 900) scale(1 -1)');
    strokes.forEach((d, i) => {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', d);
      const part = strokeParts[i];
      path.style.fill = part == null ? 'currentColor' : partColor(part);
      group.append(path);
    });
    svg.append(group);
    div.append(svg);
    return () => svg.remove();
  }, [character, showParts, finished]);

  function hint() {
    result.current.hinted = true;
    void writer.current?.highlightStroke(nextStroke.current);
  }

  function reveal() {
    const hw = writer.current;
    if (!hw) return;
    result.current.revealed = true;
    hw.cancelQuiz();
    setFinished(true);
    void hw.animateCharacter({
      onComplete: () => onDoneRef.current({ ...result.current }),
    });
  }

  return (
    <div className="handwriting">
      <div
        ref={target}
        className="writing-grid"
        role="img"
        aria-label="Drawing area: write the missing character"
      />
      <p className="credit">
        Stroke data:{' '}
        <a href="https://github.com/skishore/makemeahanzi">Make Me a Hanzi</a>,{' '}
        <a href="/licenses/ARPHICPL.txt">Arphic Public License</a>
      </p>
      {!finished && (
        <div className="handwriting-actions">
          <button type="button" className="link" onClick={hint}>
            Hint
          </button>
          <button type="button" className="link" onClick={reveal}>
            Show answer
          </button>
        </div>
      )}
    </div>
  );
}

/** How a drawing that isn't graded went. */
export function drawingVerdict({
  revealed,
  hinted,
  misses,
}: HandwritingResult): string {
  if (revealed) return 'Now try it yourself.';
  const count = `${misses} missed ${misses === 1 ? 'stroke' : 'strokes'}`;
  if (hinted)
    return misses ? `Done, with a hint and ${count}.` : 'Done, with a hint.';
  return misses ? `Done, with ${count}.` : 'Every stroke right!';
}

/**
 * What a handwriting card asks for: the word with a blank where the
 * character goes (学_ for 学生), its pinyin, and its gloss.
 */
export function HandwritingPrompt({
  word,
  character,
  revealed,
}: {
  word: Pick<WordNote, 'simplified' | 'citationPinyin' | 'definitions'>;
  character: string;
  revealed: boolean;
}) {
  const blanked = [...word.simplified].map((c, i) =>
    c === character && !revealed ? (
      <span key={i} className="blank" aria-label="blank">
        ＿
      </span>
    ) : (
      <span key={i}>{c}</span>
    ),
  );
  return (
    <>
      <p className="card-word prompt" lang="zh-Hans">
        {blanked}
      </p>
      <p lang="zh-Latn-pinyin">{displayPinyin(word.citationPinyin)}</p>
      <p className="hint">{word.definitions[0]}</p>
    </>
  );
}
