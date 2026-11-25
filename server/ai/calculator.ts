/**
 * Safe arithmetic evaluator for the calculator tool.
 * No eval(), no Function(): a hand-written tokenizer + recursive-descent parser
 * with strict grammar and a numeric-only result.
 */

type Token = { type: 'num'; value: number } | { type: 'op'; value: string } | { type: 'fn'; value: string };

const FUNCTIONS: Record<string, (n: number) => number> = {
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  log: Math.log10,
  ln: Math.log,
  exp: Math.exp,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  sign: Math.sign,
};

const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E, tau: Math.PI * 2 };

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < input.length && /[0-9._]/.test(input[j])) j++;
      // scientific notation
      if (j < input.length && /[eE]/.test(input[j]) && /[0-9]/.test(input[j + 1] ?? '')) {
        j++;
        if (/[+-]/.test(input[j])) j++;
        while (j < input.length && /[0-9]/.test(input[j])) j++;
      }
      const raw = input.slice(i, j).replace(/_/g, '');
      const value = Number(raw);
      if (!Number.isFinite(value)) throw new Error(`Invalid number: ${raw}`);
      tokens.push({ type: 'num', value });
      i = j;
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let j = i;
      while (j < input.length && /[a-zA-Z0-9]/.test(input[j])) j++;
      const word = input.slice(i, j).toLowerCase();
      if (FUNCTIONS[word]) tokens.push({ type: 'fn', value: word });
      else if (word in CONSTANTS) tokens.push({ type: 'num', value: CONSTANTS[word] });
      else throw new Error(`Unknown symbol: ${word}`);
      i = j;
      continue;
    }
    if ('+-*/%^()'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'op', value: ',' });
      i++;
      continue;
    }
    throw new Error(`Unsupported character: ${ch}`);
  }
  return tokens;
}

export function evaluateExpression(input: string): number {
  if (input.length > 500) throw new Error('Expression too long (max 500 characters).');
  const tokens = tokenize(input);
  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const eat = (value?: string): Token => {
    const token = tokens[pos];
    if (!token) throw new Error('Unexpected end of expression.');
    if (value !== undefined && !(token.type === 'op' && token.value === value)) {
      throw new Error(`Expected "${value}".`);
    }
    pos++;
    return token;
  };

  function parseExpr(): number {
    let left = parseTerm();
    while (peek()?.type === 'op' && '+-'.includes((peek() as { value: string }).value)) {
      const op = eat().value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseUnary();
    while (peek()?.type === 'op' && '*/%'.includes((peek() as { value: string }).value)) {
      const op = eat().value;
      const right = parseUnary();
      if ((op === '/' || op === '%') && right === 0) throw new Error('Division by zero.');
      left = op === '*' ? left * right : op === '/' ? left / right : left % right;
    }
    return left;
  }

  function parseUnary(): number {
    const token = peek();
    if (token?.type === 'op' && token.value === '-') {
      eat('-');
      return -parseUnary();
    }
    if (token?.type === 'op' && token.value === '+') {
      eat('+');
      return parseUnary();
    }
    if (token?.type === 'fn') {
      const name = eat().value;
      eat('(');
      // max/min style functions accept a comma list; others take one argument
      const args: number[] = [];
      const next = peek();
      const isClose = next?.type === 'op' && next.value === ')';
      if (next && !isClose) {
        args.push(parseExpr());
        while (peek()?.type === 'op' && (peek() as { value: string }).value === ',') {
          eat(',');
          args.push(parseExpr());
        }
      }
      eat(')');
      const fn = FUNCTIONS[name];
      if (args.length !== 1) throw new Error(`${name}() takes exactly one argument.`);
      return fn(args[0]);
    }
    return parsePower();
  }

  function parsePower(): number {
    const base = parsePrimary();
    if (peek()?.type === 'op' && (peek() as { value: string }).value === '^') {
      eat('^');
      return Math.pow(base, parseUnary());
    }
    return base;
  }

  function parsePrimary(): number {
    const token = peek();
    if (!token) throw new Error('Unexpected end of expression.');
    if (token.type === 'num') {
      eat();
      return token.value;
    }
    if (token.type === 'op' && token.value === '(') {
      eat('(');
      const value = parseExpr();
      eat(')');
      return value;
    }
    throw new Error('Malformed expression.');
  }

  const result = parseExpr();
  if (pos !== tokens.length) throw new Error('Unexpected trailing input.');
  if (!Number.isFinite(result)) throw new Error('Result is not a finite number.');
  return result;
}

export function formatNumber(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  return Number(value.toPrecision(12)).toString();
}
