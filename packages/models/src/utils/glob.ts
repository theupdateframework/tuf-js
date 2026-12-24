// `null` is a `*`, and a string is one literal character.
type Token = null | string | ((char: string) => boolean);

// A class has at least one member, and a `]` in first position is one.
// The lookahead keeps `[!]` from being read as a class that contains `!`.
const CLASS = /\[(?:[!^]|(?![!^]))(?:\\.|[^\\])(?:\\.|[^\]\\])*\]/suy;
const CHAR = /\\.|./suy;
const RANGE = /(\\.|.)(?:-(\\.|.))?/gsu;

// The same limit as in minimatch. Parsing takes far more memory than the text.
const MAX_PATTERN_LENGTH = 65536;

// The same few patterns are checked for every target, so their tokens are
// kept. The limits bound the memory that untrusted metadata can take up.
const MAX_CACHED_PATTERNS = 256;
const MAX_CACHED_LENGTH = 256;
const cache = new Map<string, Token[]>();

/**
 * Matches one path segment against a shell pattern, as described in glob(7).
 *
 * `*`, `?` and `[...]` are special and never match a leading dot, and `\`
 * escapes. Everything else, such as `{` or a leading `!`, is literal, and
 * POSIX classes such as `[[:alpha:]]` are not supported. An empty segment, `.`
 * and `..` only match themselves.
 */
export function matchSegment(segment: string, pattern: string): boolean {
  if (['', '.', '..'].includes(segment) || !/[*?[\\]/.test(pattern)) {
    return segment === pattern;
  }
  if (segment.startsWith('.') && !/^\\?\./.test(pattern)) {
    return false;
  }

  if (pattern.length > MAX_PATTERN_LENGTH) {
    throw new TypeError('pattern is too long');
  }

  // Without surrogates, the characters can be read from the string itself.
  const chars = /[\ud800-\udfff]/.test(segment) ? Array.from(segment) : segment;
  const tokens = getTokens(pattern);

  // What follows the last `*` has to match the end of the segment. Checking it
  // first rules out most segments early.
  let end = chars.length;
  let last = tokens.length;
  while (last > 0 && tokens[last - 1] !== null) {
    if (end === 0 || !matchChar(chars[--end], tokens[--last])) {
      return false;
    }
  }
  if (last === 0) {
    return end === 0;
  }

  // On a mismatch only the latest `*` takes one more character, so the work is
  // bounded by the length of the segment times the length of the pattern.
  let c = 0;
  let t = 0;
  let star = -1;
  let starChar = 0;
  while (t < last) {
    if (tokens[t] === null) {
      star = t++;
      starChar = c;
    } else if (c === end) {
      return false;
    } else if (matchChar(chars[c], tokens[t])) {
      c++;
      t++;
    } else if (star !== -1) {
      t = star + 1;
      c = ++starChar;
    } else {
      return false;
    }
  }
  return true;
}

function matchChar(char: string, token: Token): boolean {
  return typeof token === 'string' ? token === char : !!token?.(char);
}

function getTokens(pattern: string): Token[] {
  let tokens = cache.get(pattern);
  if (!tokens) {
    tokens = tokenize(pattern);
    if (pattern.length <= MAX_CACHED_LENGTH) {
      if (cache.size >= MAX_CACHED_PATTERNS) {
        cache.clear();
      }
      // A copy, because a piece of a split string can keep the whole string in
      // memory. Metadata paths can be megabytes long.
      cache.set(structuredClone(pattern), tokens);
    }
  }
  return tokens;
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
    return null;
  }
  if (text === '?') {
    return () => true;
  }
  if (text.length === 1 || !text.startsWith('[')) {
    return unescape(text);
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
