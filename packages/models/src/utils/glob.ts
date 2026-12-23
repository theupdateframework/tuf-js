type Token = '*' | ((char: string) => boolean);

// A class has at least one member, and a `]` in first position is one.
// The lookahead keeps `[!]` from being read as a class that contains `!`.
const CLASS = /\[(?:[!^]|(?![!^]))(?:\\.|[^\\])(?:\\.|[^\]\\])*\]/suy;
const CHAR = /\\.|./suy;
const RANGE = /(\\.|.)(?:-(\\.|.))?/gsu;

/**
 * Matches one path segment against a shell pattern, as described in glob(7).
 *
 * `*`, `?` and `[...]` are special and never match a leading dot, and `\`
 * escapes. Everything else, such as `{` or a leading `!`, is literal.
 */
export function matchSegment(segment: string, pattern: string): boolean {
  if (segment === '' || segment === '.' || segment === '..') {
    return segment === pattern;
  }
  if (segment.startsWith('.') && !/^\\?\./.test(pattern)) {
    return false;
  }

  const chars = Array.from(segment);
  const tokens = tokenize(pattern);

  // On a mismatch only the last `*` takes one more character, so the work is
  // bounded by the length of the segment times the length of the pattern.
  let c = 0;
  let t = 0;
  let star = -1;
  let starChar = 0;
  while (c < chars.length) {
    const token = tokens[t];
    if (token === '*') {
      star = t++;
      starChar = c;
    } else if (token?.(chars[c])) {
      c++;
      t++;
    } else if (star !== -1) {
      t = star + 1;
      c = ++starChar;
    } else {
      return false;
    }
  }
  return tokens.slice(t).every((token) => token === '*');
}

function tokenize(pattern: string): Token[] {
  const tokens: Token[] = [];
  // Once one `[` is never closed, no later one is either.
  let unclosed = false;
  for (let i = 0; i < pattern.length;) {
    let text: string | undefined;
    if (pattern[i] === '[' && !unclosed) {
      text = matchAt(CLASS, pattern, i);
      unclosed = text === undefined;
    }
    text ??= matchAt(CHAR, pattern, i) as string;
    tokens.push(toToken(text));
    i += text.length;
  }
  return tokens;
}

function matchAt(regex: RegExp, text: string, index: number) {
  regex.lastIndex = index;
  return regex.exec(text)?.[0];
}

function toToken(text: string): Token {
  if (text === '*') {
    return text;
  }
  if (text === '?') {
    return () => true;
  }
  if (text.length === 1 || !text.startsWith('[')) {
    const literal = unescape(text);
    return (char) => char === literal;
  }

  const negated = /^\[[!^]/.test(text);
  const ranges = Array.from(
    text.slice(negated ? 2 : 1, -1).matchAll(RANGE),
    ([, from, to = from]) => [codePoint(from), codePoint(to)]
  ).filter(([from, to]) => from <= to);
  // A class with only reversed ranges, such as `[!z-a]`, matches nothing.
  return (char) => {
    const point = char.codePointAt(0) as number;
    return (
      ranges.length > 0 &&
      ranges.some(([from, to]) => from <= point && point <= to) !== negated
    );
  };
}

function unescape(text: string): string {
  return text.length > 1 && text.startsWith('\\') ? text.slice(1) : text;
}

function codePoint(text: string): number {
  return unescape(text).codePointAt(0) as number;
}
