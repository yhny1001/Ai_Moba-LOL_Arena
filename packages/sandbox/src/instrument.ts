// Only executable tokens carry offsets. RegExp character classes, escapes and template raw
// segments must stay byte-for-byte intact; interpolations are scanned as JavaScript again.
interface Token {
  value: string;
  start: number;
  end: number;
}
export class WorkspaceModulePolicyError extends Error {}

export function instrument(source: string, guard: string, parses: (candidate: string) => boolean): string {
  // An escaped keyword is legal as an IdentifierName (e.g. a method), never as the
  // import operator. Ask the same parser that will execute this body, independently
  // of the instrumentation scanner and of Node's VM module flags.
  if (/\bimport\b/.test(source) && !parses(source.replace(/\bimport\b/g, '\\u0069mport')))
    throw new WorkspaceModulePolicyError('Only relative CommonJS imports are supported');
  const tokens: Token[] = [];
  const slashes: { start: number; regex: boolean }[] = [];
  const wordToken = /(?:[$_\p{ID_Start}]|\\u(?:[\da-fA-F]{4}|\{[\da-fA-F]+\}))(?:[$\u200c\u200d\p{ID_Continue}]|\\u(?:[\da-fA-F]{4}|\{[\da-fA-F]+\}))*|\d[\w]*/uy;
  const punctuators = [
    '>>>=',
    '===',
    '!==',
    '>>>',
    '**=',
    '&&=',
    '||=',
    '??=',
    '<<=',
    '>>=',
    '...',
    '=>',
    '+=',
    '-=',
    '*=',
    '/=',
    '%=',
    '&=',
    '|=',
    '^=',
    '==',
    '!=',
    '<=',
    '>=',
    '++',
    '--',
    '?.',
    '&&',
    '||',
    '??',
    '<<',
    '>>',
    '**',
  ];
  let i = 0, verifyIndividually = false;
  function token(value: string, start: number) {
    tokens.push({ value, start, end: i });
  }
  function quoted(end: string, regex = false) {
    let inClass = false;
    for (i++; i < source.length;) {
      const c = source[i++];
      if (c === '\\') {
        i++;
        continue;
      }
      if (regex && c === '[') inClass = true;
      if (regex && c === ']') inClass = false;
      if (c === end && !inClass) break;
    }
    if (regex) while (i < source.length && /[a-z]/i.test(source[i]!)) i++;
  }
  function scan(interpolation: boolean) {
    let depth = 0,
      expression = true;
    const controls: boolean[] = [],
      statementBlocks: boolean[] = [];
    let afterStatementHead = false;
    while (i < source.length) {
      const start = i,
        c = source[i]!,
        next = source[i + 1];
      if (/\s/u.test(c)) {
        i++;
        continue;
      }
      if (c === '/' && next === '/') {
        while (i < source.length && !/[\r\n\u2028\u2029]/u.test(source[i]!)) i++;
        continue;
      }
      if (c === '/' && next === '*') {
        const end = source.indexOf('*/', i + 2);
        i = end < 0 ? source.length : end + 2;
        continue;
      }
      if (c === '/') {
        // (?:) matches an empty string inside a RegExp but is invalid after division.
        if (verifyIndividually) expression = parses(source.slice(0,i+1) + '(?:)' + source.slice(i+1));
        else slashes.push({ start, regex: expression });
      }
      if (c === "'" || c === '"' || (c === '/' && expression)) {
        quoted(c, c === '/');
        token('#literal', start);
        expression = false;
        continue;
      }
      if (c === '`') {
        i++;
        token('#template', start);
        while (i < source.length) {
          const part = source[i++];
          if (part === '\\') i++;
          else if (part === '`') break;
          else if (part === '$' && source[i] === '{') {
            i++;
            token('{', i - 1);
            scan(true);
          }
        }
        token('#literal', i);
        expression = false;
        continue;
      }
      wordToken.lastIndex = start;
      const word = wordToken.exec(source)?.[0];
      if (word !== undefined) {
        i = wordToken.lastIndex;
        token(word, start);
        const receiver = tokens.at(-2)?.value;
        expression = receiver !== '.' && receiver !== '?.' && /^(return|throw|case|yield|await|typeof|void|delete|new|in|of|instanceof|else|do)$/.test(word);
        continue;
      }
      const prev = tokens.at(-1)?.value;
      const value = punctuators.find((op) => source.startsWith(op, i)) ?? c;
      i += value.length;
      token(value, start);
      if (c === '(') {
        const declaration =
          tokens.at(-3)?.value === 'function' && (!tokens.at(-4) || [';', '}', '{'].includes(tokens.at(-4)!.value));
        const receiver = tokens.at(-3)?.value;
        controls.push(declaration || receiver !== '.' && receiver !== '?.' && /^(if|for|while|with|switch|catch)$/.test(prev ?? ''));
      }
      if (c === '{') {
        depth++;
        statementBlocks.push(
          !prev ||
            [';', '}', 'else', 'try', 'finally', 'do'].includes(prev) ||
            (prev === '{' && statementBlocks.at(-1) === true) ||
            (prev === ')' && afterStatementHead),
        );
      }
      if (c === '}' && depth-- === 0 && interpolation) return;
      if (c === ')') {
        afterStatementHead = controls.pop() ?? false;
        expression = afterStatementHead;
      } else if (c === '}') expression = statementBlocks.pop() ?? false;
      else expression = ![']', '.', '?.', '++', '--'].includes(value);
    }
  }
  scan(false);
  if (slashes.length) {
    // Verify every lexical goal in one parse. A remainder token has precisely the
    // grammar of division and cannot start a RegExp. Only ambiguous files need a
    // second scan with V8 resolving individual positions. Probes are never run.
    let probe = '', last = 0;
    for (const {start, regex} of slashes) {
      probe += source.slice(last,start) + (regex ? '/(?:)' : '%');
      last = start + 1;
    }
    if (!parses(probe + source.slice(last))) {
      verifyIndividually = true;
      tokens.length = 0;
      i = 0;
      scan(false);
    }
  }
  const stack: number[] = [],
    pairs = new Map<number, number>();
  for (const [n, t] of tokens.entries()) {
    if (['(', '[', '{'].includes(t.value)) stack.push(n);
    if ([')', ']', '}'].includes(t.value)) {
      const open = stack.pop();
      if (open !== undefined) {
        pairs.set(n, open);
        pairs.set(open, n);
      }
    }
  }
  const inserts = new Map<number, string>();
  const replacements = new Map<number, {end: number; text: string}>();
  function replace(t: Token, text: string) {
    replacements.set(t.start, {end:t.end, text});
  }
  function add(pos: number, text: string) {
    inserts.set(pos, (inserts.get(pos) ?? '') + text);
  }
  function expressionEnd(start: number) {
    let end = start,
      ternaries = 0;
    while (end < tokens.length) {
      const here = tokens[end]!;
      if ([',', ';', ')', ']', '}'].includes(here.value) || (here.value === ':' && !ternaries)) break;
      if (here.value === '?') ternaries++;
      if (here.value === ':') ternaries--;
      const previous = tokens[end - 1];
      if (end > start && previous && /[\r\n\u2028\u2029]/.test(source.slice(previous.end, here.start))) {
        const endsValue = /^(?:[\w$]+|#literal|\)|\]|\}|\+\+|--)$/.test(previous.value);
        const startsStatement = /^[a-zA-Z_$]/.test(here.value) && !['in', 'instanceof'].includes(here.value);
        if (['++', '--'].includes(here.value) || (startsStatement && ['++', '--'].includes(previous.value))) {
          // A line break forbids a postfix update, but the RHS may still need a
          // prefix operand (e.g. "a += b +\n++c" or "a += ++\nc").
          if (parses(source.slice(0, here.start) + ';' + source.slice(here.start))) break;
        } else if ((endsValue && startsStatement) || /^(return|throw|break|continue|const|let|var)$/.test(here.value)) break;
      }
      end = (pairs.get(end) ?? end) + 1;
    }
    return end - 1;
  }
  function memberStart(end: number): number {
    let start = end;
    while (start > 0) {
      const token = tokens[start]!.value;
      if (token === ']' || token === ')') {
        start = pairs.get(start) ?? start;
        const before = tokens[start - 1]?.value;
        if (before && (/^(?:[$\w\p{ID_Start}]|\\u)/u.test(before) && !/^(return|throw|case|yield|await|new|void|typeof|delete|else|do|in|of|instanceof)$/.test(before) ||
            [']',')','#literal'].includes(before))) { start--; continue; }
      }
      if (tokens[start-1]?.value === '#') start--;
      if (tokens[start-1]?.value === '.' || tokens[start-1]?.value === '?.') { start -= 2; continue; }
      if (tokens[start-1]?.value === 'new') start--;
      break;
    }
    return start;
  }
  for (const [n, t] of tokens.entries()) {
    const previous = tokens[n - 1]?.value,
      next = tokens[n + 1];
    if (['.', '?.'].includes(previous ?? '')) continue;
    if (t.value === 'while' && next?.value === '(') {
      const close = tokens[pairs.get(n + 1) ?? -1];
      if (close && tokens[(pairs.get(n + 1) ?? -1) + 1]?.value !== '{') {
        // The comma expression also covers the condition at the end of an unbraced do/while.
        if (close.start > next.end) add(next.end, guard + '(),');
      }
    }
    const forHead = next?.value === 'await' ? n + 2 : n + 1;
    if (t.value === 'for' && tokens[forHead]?.value === '(') {
      const body = tokens[(pairs.get(forHead) ?? -2) + 1];
      if (body && body.value !== '{') add(body.start, 'if ((' + guard + '(), false)) {} else ');
    }
    if (t.value === '{' && (previous === '=>' || previous === 'do' || previous === ')')) {
      const open = pairs.get(n - 1) ?? -1;
      const head = tokens[open - 1]?.value;
      let callee = open - 1;
      while (callee >= 2 && tokens[callee - 1]?.value === '.') callee -= 2;
      const classBody = previous === ')' && tokens[callee - 1]?.value === 'extends';
      // switch clauses and class bodies cannot start with an expression statement.
      // A method named switch or extends can, and must charge its invocation.
      const statementBody = !(classBody || head === 'switch' || head === 'extends') ||
        parses(source.slice(0,t.end) + ';(void 0);' + source.slice(t.end));
      if (statementBody) {
        // Empty unconditional cycles cannot produce any observable work before exhausting fuel.
        const unconditional = head === 'while' && n === open + 3 && tokens[open+1]?.value === 'true' ||
          head === 'for' && n === open + 4 && tokens[open+1]?.value === ';' && tokens[open+2]?.value === ';';
        add(t.end, guard + (next?.value === '}' && unconditional ? '.exhaust();' : '();'));
      }
    }
    // Ropes can represent a huge logical string while occupying very little V8 heap.
    // Check the new value of concatenating assignments before it can escape the step.
    if ((t.value === '+=' || t.value === '=') && next) {
      let memberEnd = n-1;
      while (tokens[memberEnd]?.value === ')' && pairs.has(memberEnd)) memberEnd--;
      const lhs = tokens[memberEnd];
      if (lhs) {
        const end = expressionEnd(n + 1);
        if (t.value === '+=') {
          const start = memberStart(memberEnd);
          const key = lhs.value === ']' ? pairs.get(memberEnd) : undefined;
          const dot = tokens[memberEnd-1]?.value === '.';
          if ((key !== undefined || dot) && tokens[start]?.value !== 'super') {
            // Capture the reference and its old value before evaluating the RHS.
            // The writer inherits the original strict/sloppy assignment semantics.
            add(tokens[start]!.start,guard + '.add(');
            if (key !== undefined) {
              replace(tokens[key]!,',(');
              replace(lhs,'),(o,k,v)=>o[k]=v)');
            } else {
              replace(tokens[memberEnd-1]!,',');
              replace(lhs,'"' + lhs.value + '",(o,k,v)=>o[k]=v)');
            }
            replace(t,'(');
            add(tokens[end]!.end,')');
          } else if (start === memberEnd && /^(?:[$_\p{ID_Start}]|\\u)/u.test(lhs.value)) {
            replace(t,'=' + guard + '.value(' + lhs.value + '+(');
            add(tokens[end]!.end,'))');
          } else {
            add(tokens[memberStart(n-1)]!.start,guard + '.value(');
            add(tokens[end]!.end,')');
          }
        } else if (tokens.slice(n + 1, end + 1).some((v) => v.value === '+')) {
          add(next.start, guard + '.value(');
          add(tokens[end]!.end, ')');
        }
      }
    }
    if (t.value === '=>' && next && next.value !== '{') {
      add(next.start, '(' + guard + '(),');
      add(tokens[expressionEnd(n + 1)]!.end, ')');
    }
  }
  let result = '',
    last = 0;
  for (const pos of [...new Set([...inserts.keys(), ...replacements.keys()])].sort((a, b) => a-b)) {
    const replacement = replacements.get(pos);
    result += source.slice(last,pos) + (inserts.get(pos) ?? '') + (replacement?.text ?? '');
    last = replacement?.end ?? pos;
  }
  return result + source.slice(last);
}
