import { matchSegment } from '../../src/utils/glob';

describe('matchSegment', () => {
  it.each([
    // Examples from the TUF specification
    ['foo.tgz', '*.tgz', true],
    ['foo.txt', '*.tgz', false],
    ['foo-version-2.tgz', 'foo-version-?.tgz', true],
    ['foo-version-alpha.tgz', 'foo-version-?.tgz', false],
    ['foo.tgz', 'foo.tgz', true],
    ['bar.tgz', 'foo.tgz', false],
    // Wildcards
    ['foo', '*', true],
    ['foo', 'foo*', true],
    ['abcbd', 'a*b?', true],
    ['abcb', 'a*b?', false],
    ['aba', '*ab*', true],
    ['ab', 'ab*b', false],
    ['aab', '*ab', true],
    ['abab', '*ab*ab', true],
    ['ab', '*ab*ab', false],
    ['a😀b😀', '*😀?😀', true],
    ['a😀', 'a??', false],
    ['', '*', false],
    ['', '', true],
    ['a', '', false],
    ['a\nb', 'a?b', true],
    ['a\nb', 'a\n*', true],
    ['ab', '?', false],
    ['ab', 'a**b', true],
    ['a'.repeat(300), 'a'.repeat(299) + '*', true],
    ['😀', '?', true],
    // Character classes
    ['b', '[abc]', true],
    ['d', '[abc]', false],
    ['b', '[a-c]', true],
    ['b', '[!a-c]', false],
    ['d', '[^a-c]', true],
    [']', '[]]', true],
    [']', '[!]b]', false],
    ['😁', '[😀-🙏]', true],
    ['😀', '\ud83d*', false],
    ['-', '[a-]', true],
    ['[a', '[a', true],
    ['[]', '[]', true],
    ['a', '[!]', false],
    ['a', '[^]', false],
    ['a', '[!]b]', true],
    ['[!]', '[!]', true],
    ['b', '[z-a]', false],
    ['b', '[!z-a]', false],
    ['b', '[!z-ac]', true],
    // Escapes
    ['\\', '\\', true],
    ['*', '\\*', true],
    ['a', '\\*', false],
    [']', '[\\]]', true],
    ['-', '[a\\-c]', true],
    ['b', '[a\\-c]', false],
    ['!', '[\\!a]', true],
    // Leading dots
    ['.foo', '*', false],
    ['.foo', '?foo', false],
    ['.foo', '[!a]foo', false],
    ['.foo', '.*', true],
    ['.foo', '\\.*', true],
    ['..', '.*', false],
    ['.', '\\.', false],
    // Everything else is literal
    ['a', '{a,b}', false],
    ['{a,b}', '{a,b}', true],
    ['a', '!b', false],
    ['!b', '!b', true],
    ['#a', '#a', true],
    ['+(a)', '+(a)', true],
    ['Foo', 'foo', false],
  ])('%j against %j is %j', (segment, pattern, expected) => {
    expect(matchSegment(segment, pattern)).toBe(expected);
    // Again, with the pattern in the cache
    expect(matchSegment(segment, pattern)).toBe(expected);
  });

  it('matches more patterns than the cache holds', () => {
    for (let i = 0; i < 1000; i++) {
      expect(matchSegment(`${i}.tgz`, `${i}.*`)).toBe(true);
      expect(matchSegment(`${i}.tgz`, `${i + 1}.*`)).toBe(false);
    }
  });

  it.each([
    ['many stars', 'a'.repeat(5000), '*a'.repeat(50) + 'b'],
    ['many stars in the middle', 'a'.repeat(5000), '*a'.repeat(50) + '*b*'],
    ['unclosed classes', 'a', '['.repeat(50000)],
    ['unclosed negated classes', 'a', '[!'.repeat(30000)],
  ])('is fast with %s', (_, segment, pattern) => {
    const start = performance.now();
    expect(matchSegment(segment, pattern)).toBe(false);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it('rejects a pattern that is too long', () => {
    expect(() => matchSegment('a', '*'.repeat(65536))).not.toThrow();
    expect(() => matchSegment('a', '*'.repeat(65537))).toThrow(TypeError);
  });
});
