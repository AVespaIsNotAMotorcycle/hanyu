import {
  useLayoutEffect,
  useRef,
  useState,
  type TextareaHTMLAttributes,
} from 'react';
import type { HskLevel } from '@hanyu/shared';
import { PinyinSuggestions } from '../PinyinSuggestions';

/**
 * A box to write Chinese in. Most visitors won't have a Chinese keyboard, so
 * typed pinyin brings up the words it could spell.
 */
export function ChineseInput({
  value,
  onChange,
  level,
  disabled,
  onKeyDown,
  ...rest
}: {
  value: string;
  onChange: (value: string) => void;
  level: HskLevel;
} & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'>) {
  const [caret, setCaret] = useState(0);
  const [composing, setComposing] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);

  // Put the caret after a word chosen from the suggestions.
  useLayoutEffect(() => {
    if (pendingCaret.current !== null && box.current) {
      box.current.focus();
      box.current.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  }, [value]);

  return (
    <div className="chinese-input">
      {!disabled && (
        <PinyinSuggestions
          text={value}
          // The value can be cleared from outside, leaving the caret past its end.
          caret={Math.min(caret, value.length)}
          level={level}
          disabled={composing}
          wordsPath="/embed/words"
          onReplace={(next) => {
            pendingCaret.current = next.caret;
            onChange(next.text);
            setCaret(next.caret);
          }}
        />
      )}
      <textarea
        {...rest}
        ref={box}
        lang="zh-Hans"
        value={value}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value);
          setCaret(event.target.selectionStart);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
