//! Parser for the author's bounded condition language. There is no script VM,
//! host access, assignment, evaluation of user code or unbounded recursion.
use crate::{
    rules::{button, metric, metric_watch, signal, Inputs, LEVELS},
    Result,
};
#[derive(Debug, Clone)]
enum Token {
    Number(f64),
    Word(String),
    Text(String),
    Op(String),
    End,
}
fn lex(source: &str) -> Result<Vec<Token>> {
    let invalid = || "表达式包含无法识别的字符".to_string();
    let mut out = Vec::new();
    let mut s = source;
    while !s.trim_start().is_empty() {
        s = s.trim_start();
        if s.starts_with("//") {
            s = s.split_once('\n').map_or("", |(_, s)| s);
            continue;
        }
        if let Some(rest) = s.strip_prefix("/*") {
            s = rest.split_once("*/").ok_or_else(invalid)?.1;
            continue;
        }
        let c = s.chars().next().unwrap();
        if c.is_alphabetic() || matches!(c, '_' | '$') {
            let n = s
                .find(|c: char| !c.is_alphanumeric() && !matches!(c, '_' | '$'))
                .unwrap_or(s.len());
            out.push(Token::Word(s[..n].into()));
            s = &s[n..];
        } else if c.is_ascii_digit() || c == '.' {
            let mut n = 0;
            let bytes = s.as_bytes();
            while bytes.get(n).is_some_and(u8::is_ascii_digit) {
                n += 1;
            }
            if bytes.get(n) == Some(&b'.') {
                n += 1;
                while bytes.get(n).is_some_and(u8::is_ascii_digit) {
                    n += 1;
                }
            }
            if matches!(bytes.get(n), Some(b'e' | b'E')) {
                n += 1;
                if matches!(bytes.get(n), Some(b'+' | b'-')) {
                    n += 1;
                }
                while bytes.get(n).is_some_and(u8::is_ascii_digit) {
                    n += 1;
                }
            }
            let f: f64 = s[..n].parse().map_err(|_| invalid())?;
            if !f.is_finite() {
                return Err(invalid());
            }
            out.push(Token::Number(f));
            s = &s[n..];
        } else if c == '"' || c == '\'' {
            s = &s[1..];
            let mut raw = String::from("\"");
            loop {
                let v = s.chars().next().ok_or_else(invalid)?;
                s = &s[v.len_utf8()..];
                if c == v {
                    break;
                }
                if v == '\\' {
                    let next = s.chars().next().ok_or_else(invalid)?;
                    s = &s[next.len_utf8()..];
                    if next != '\'' {
                        raw.push('\\');
                    }
                    raw.push(next);
                } else {
                    if v == '"' {
                        raw.push('\\');
                    }
                    raw.push(v);
                }
            }
            raw.push('"');
            out.push(Token::Text(
                serde_json::from_str(&raw).map_err(|_| invalid())?,
            ));
        } else {
            let op = [
                "===", "!==", "==", "!=", "<=", ">=", "&&", "||", "(", ")", ";", ",", "!", "+",
                "-", "*", "/", "%", "<", ">", "?", ":", "=",
            ]
            .into_iter()
            .find(|v| s.starts_with(v))
            .ok_or_else(invalid)?;
            out.push(Token::Op(op.to_string()));
            s = &s[op.len()..];
        }
        if out.len() > 512 {
            return Err("表达式过长".into());
        }
    }
    out.push(Token::End);
    Ok(out)
}

#[derive(Clone)]
enum Op {
    Constant(f64),
    Metric(usize),
    Signal(u64),
    Button(u8),
    State(String),
    Local(usize),
    Save(usize),
    Unary(String),
    Binary(String),
    Choose,
    Clamp,
}
#[derive(Clone, Copy, PartialEq)]
enum Ty {
    Number,
    Boolean(bool),
}
use Ty::*;
impl Ty {
    fn pulse(self) -> bool {
        self == Boolean(true)
    }
    fn boolean(self) -> bool {
        self != Number
    }
    fn expect(self, kind: Ty) -> Result<()> {
        if self.boolean() == kind.boolean() {
            Ok(())
        } else {
            Err("表达式的数据类型不匹配".into())
        }
    }
}
#[derive(Clone)]
pub struct Expression {
    code: Vec<Op>,
    pub pulse_only: bool,
    pulses: u64,
}
struct Parser {
    tokens: Vec<Token>,
    pos: usize,
    code: Vec<Op>,
    needs: u64,
    pulses: u64,
    locals: Vec<(String, Ty)>,
}
const FUN: [&str; 9] = [
    "event", "pressed", "inState", "abs", "sqrt", "min", "max", "hypot", "clamp",
];
impl Parser {
    fn peek(&self) -> &Token {
        &self.tokens[self.pos]
    }
    fn pop(&mut self) -> Result<Token> {
        let t = self.peek().clone();
        if matches!(t, Token::End) {
            return Err("表达式不完整".into());
        }
        self.pos += 1;
        Ok(t)
    }
    fn eat(&mut self, op: &str) -> bool {
        if matches!(self.peek(),Token::Op(o)|Token::Word(o) if o==op) {
            self.pos += 1;
            true
        } else {
            false
        }
    }
    fn expect(&mut self, op: &str) -> Result<()> {
        if self.eat(op) {
            Ok(())
        } else {
            Err(format!("表达式需要 {op}"))
        }
    }
    fn call(&mut self, name: String, depth: u32) -> Result<Ty> {
        if matches!(name.as_str(), "event" | "pressed" | "inState") {
            let Token::Text(v) = self.pop()? else {
                return Err("需要字符串参数".into());
            };
            if v.trim().is_empty() || v.chars().count() > 64 {
                return Err("字符串长度无效".into());
            }
            self.expect(")")?;
            match name.as_str() {
                "event" => {
                    let sig = signal(&v).ok_or("未知事件")?;
                    self.needs |= sig;
                    self.pulses |= sig & !LEVELS;
                    self.code.push(Op::Signal(sig));
                    return Ok(Boolean(sig & LEVELS == 0));
                }
                "pressed" => {
                    let mask = button(&v)?;
                    self.needs |= super::rules::button_watch(mask);
                    self.code.push(Op::Button(mask));
                }
                _ => self.code.push(Op::State(v)),
            }
            return Ok(Boolean(false));
        }
        let (args, op) = match name.as_str() {
            "abs" | "sqrt" => (1, Op::Unary(name)),
            "min" | "max" | "hypot" => (2, Op::Binary(name)),
            "clamp" => (3, Op::Clamp),
            _ => return Err("只能使用内置函数".into()),
        };
        for i in 0..args {
            if i > 0 {
                self.expect(",")?;
            }
            self.expr(0, depth + 1)?.expect(Number)?;
        }
        self.expect(")")?;
        self.code.push(op);
        Ok(Number)
    }
    fn expr(&mut self, min: u8, depth: u32) -> Result<Ty> {
        if depth > 16 {
            return Err("表达式嵌套过深".into());
        }
        let mut ty = match self.pop()? {
            Token::Number(n) => {
                self.code.push(Op::Constant(n));
                Number
            }
            Token::Word(id) => match id.as_str() {
                "true" | "false" => {
                    self.code.push(Op::Constant((id == "true") as u8 as f64));
                    Boolean(false)
                }
                _ if self.eat("(") => self.call(id, depth)?,
                _ => {
                    if let Some(idx) = metric(&id) {
                        self.code.push(Op::Metric(idx));
                        self.needs |= metric_watch(idx);
                        Number
                    } else if let Some(i) = self.locals.iter().position(|v| v.0 == id) {
                        self.code.push(Op::Local(i));
                        self.locals[i].1
                    } else {
                        return Err(format!("未知变量 {id}"));
                    }
                }
            },
            Token::Op(op) if op == "(" => {
                let t = self.expr(0, depth + 1)?;
                self.expect(")")?;
                t
            }
            Token::Op(op) if matches!(op.as_str(), "!" | "+" | "-") => {
                let ty = if op == "!" { Boolean(false) } else { Number };
                self.expr(8, depth + 1)?.expect(ty)?;
                self.code.push(Op::Unary(op));
                ty
            }
            _ => return Err("无法读取表达式".into()),
        };
        while let Token::Op(op) = self.peek().clone() {
            let precedence = match op.as_str() {
                "?" => 1,
                "||" => 2,
                "&&" => 3,
                "==" | "===" | "!=" | "!==" => 4,
                ">" | ">=" | "<" | "<=" => 5,
                "+" | "-" => 6,
                "*" | "/" | "%" => 7,
                _ => break,
            };
            if precedence < min {
                break;
            }
            self.pos += 1;
            if op == "?" {
                ty.expect(Boolean(false))?;
                let yes = self.expr(0, depth + 1)?;
                self.expect(":")?;
                let no = self.expr(0, depth + 1)?;
                no.expect(yes)?;
                ty = if yes.boolean() {
                    Boolean(yes.pulse() && no.pulse())
                } else {
                    Number
                };
                self.code.push(Op::Choose);
            } else {
                let rhs = self.expr(precedence + 1, depth + 1)?;
                rhs.expect(ty)?;
                ty = match precedence {
                    2 | 3 => {
                        ty.expect(Boolean(false))?;
                        Boolean(if precedence == 2 {
                            ty.pulse() && rhs.pulse()
                        } else {
                            ty.pulse() || rhs.pulse()
                        })
                    }
                    4 => Boolean(false),
                    5 => {
                        ty.expect(Number)?;
                        Boolean(false)
                    }
                    _ => {
                        ty.expect(Number)?;
                        Number
                    }
                };
                self.code.push(Op::Binary(op));
            }
        }
        Ok(ty)
    }
}
impl Expression {
    pub fn parse(text: &str, needs: &mut u64) -> Result<Self> {
        let mut p = Parser {
            tokens: lex(text)?,
            code: vec![],
            pos: 0,
            needs: 0,
            pulses: 0,
            locals: vec![],
        };
        while p.eat("const") {
            let Token::Word(name) = p.pop()? else {
                return Err("const 需要变量名".into());
            };
            if p.locals.len() >= 12
                || metric(&name).is_some()
                || FUN.contains(&name.as_str())
                || p.locals.iter().any(|(n, _)| n == &name)
                || matches!(name.as_str(), "const" | "return" | "true" | "false")
            {
                return Err("无效或重复的常量名".into());
            }
            p.expect("=")?;
            let ty = p.expr(0, 0)?;
            p.code.push(Op::Save(p.locals.len()));
            p.locals.push((name, ty));
            p.eat(";");
        }
        p.eat("return");
        let ty = p.expr(0, 0)?;
        p.eat(";");
        if !ty.boolean() || !matches!(p.peek(), Token::End) {
            return Err("脚本必须返回一个布尔表达式".into());
        }
        if p.code.len() > 120 + p.locals.len() {
            return Err("表达式过长".into());
        }
        *needs |= p.needs;
        Ok(Self {
            code: p.code,
            pulse_only: ty.pulse(),
            pulses: p.pulses,
        })
    }
    pub fn read(&self, f: &Inputs) -> (bool, bool) {
        let mut stack = [0.; 132];
        let mut n = 0;
        let mut vars = [0.; 12];
        let flag = |x: bool| if x { 1. } else { 0. };
        for op in &self.code {
            let y = match op {
                Op::Constant(v) => *v,
                Op::Metric(i) => f.metrics[*i],
                Op::Signal(s) => flag(f.events & s != 0),
                Op::Button(mask) => flag(f.held & mask != 0),
                Op::State(state) => flag(f.state == state),
                Op::Local(i) => vars[*i],
                Op::Save(i) => {
                    n -= 1;
                    vars[*i] = stack[n];
                    continue;
                }
                Op::Unary(s) => {
                    n -= 1;
                    let a: f64 = stack[n];
                    if !a.is_finite() {
                        f64::NAN
                    } else {
                        match s.as_str() {
                            "!" => flag(a == 0.),
                            "-" => -a,
                            "sqrt" => a.sqrt(),
                            "abs" => a.abs(),
                            _ => a,
                        }
                    }
                }
                Op::Choose => {
                    n -= 3;
                    match stack[n] {
                        1. => stack[n + 1],
                        0. => stack[n + 2],
                        _ => f64::NAN,
                    }
                }
                Op::Clamp => {
                    n -= 3;
                    if stack[n..n + 3].iter().all(|v| v.is_finite()) {
                        stack[n].max(stack[n + 1]).min(stack[n + 2])
                    } else {
                        f64::NAN
                    }
                }
                Op::Binary(s) => {
                    n -= 2;
                    let (a, b) = (stack[n], stack[n + 1]);
                    match s.as_str() {
                        "&&" => flag(a == 1. && b == 1.),
                        "||" => flag(a == 1. || b == 1.),
                        _ if !a.is_finite() || !b.is_finite() => f64::NAN,
                        "+" => a + b,
                        "-" => a - b,
                        "*" => a * b,
                        "/" => a / b,
                        "%" => a % b,
                        "min" => a.min(b),
                        "max" => a.max(b),
                        "hypot" => a.hypot(b),
                        "==" | "===" => flag(a == b),
                        "!=" | "!==" => flag(a != b),
                        ">" => flag(a > b),
                        "<" => flag(a < b),
                        ">=" => flag(a >= b),
                        _ => flag(a <= b),
                    }
                }
            };
            stack[n] = if y.is_finite() { y } else { f64::NAN };
            n += 1;
        }
        (
            stack[0] == 1.,
            self.pulse_only || self.pulses & f.events != 0,
        )
    }
}
