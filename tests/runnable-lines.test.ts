import { test } from "node:test";
import assert from "node:assert/strict";
import { findRunnableGutterLines } from "../lib/runnable-lines";

test("Java standard class and main method get IntelliJ-style class and method gutter targets", () => {
  const src = `package day01;

public class Main {
    public static void main(String[] args) {
        System.out.println("hi");
    }
}
`;
  assert.deepEqual(findRunnableGutterLines(src, "java", "src/Main.java"), [
    { line: 3, kind: "class", symbol: "Main", label: "Run 'Main.main()'" },
    { line: 4, kind: "method", symbol: "Main.main", label: "Run 'Main.main()'" },
  ]);
});

test("Java only marks classes that directly contain a runnable main method", () => {
  const src = `class Helper {
    static int solve(int x) {
        return x + 1;
    }
}

public class Part2 {
    public static void main(String[] args) {
        System.out.println(Helper.solve(41));
    }
}
`;
  assert.deepEqual(findRunnableGutterLines(src, "java", "src/Part2.java"), [
    { line: 7, kind: "class", symbol: "Part2", label: "Run 'Part2.main()'" },
    { line: 8, kind: "method", symbol: "Part2.main", label: "Run 'Part2.main()'" },
  ]);
});

test("Java 25 compact top-level main and instance/varargs main declarations are detected", () => {
  const compactTopLevel = `void main() {
    IO.println("compact");
}
`;
  assert.deepEqual(
    findRunnableGutterLines(compactTopLevel, "java", "src/Quick.java"),
    [{ line: 1, kind: "method", symbol: "main", label: "Run 'main()'" }],
  );

  const instanceAndVarargs = `class Runner {
    void main() {}
}

class VarargsRunner {
    static void main(String... args) {}
}

class CStyleArrayRunner {
    public static void main(final String args[]) {}
}
`;
  assert.deepEqual(
    findRunnableGutterLines(instanceAndVarargs, "java", "src/Runners.java"),
    [
      { line: 1, kind: "class", symbol: "Runner", label: "Run 'Runner.main()'" },
      { line: 2, kind: "method", symbol: "Runner.main", label: "Run 'Runner.main()'" },
      {
        line: 5,
        kind: "class",
        symbol: "VarargsRunner",
        label: "Run 'VarargsRunner.main()'",
      },
      {
        line: 6,
        kind: "method",
        symbol: "VarargsRunner.main",
        label: "Run 'VarargsRunner.main()'",
      },
      {
        line: 9,
        kind: "class",
        symbol: "CStyleArrayRunner",
        label: "Run 'CStyleArrayRunner.main()'",
      },
      {
        line: 10,
        kind: "method",
        symbol: "CStyleArrayRunner.main",
        label: "Run 'CStyleArrayRunner.main()'",
      },
    ],
  );
});

test("Java annotations do not shift gutter markers away from class or main lines", () => {
  const src = `@SuppressWarnings("all")
public class Annotated {
    @SuppressWarnings({"unused", "preview"})
    public static void main(String[] args) throws Exception {
    }
}
`;
  assert.deepEqual(findRunnableGutterLines(src, "java", "src/Annotated.java"), [
    {
      line: 2,
      kind: "class",
      symbol: "Annotated",
      label: "Run 'Annotated.main()'",
    },
    {
      line: 4,
      kind: "method",
      symbol: "Annotated.main",
      label: "Run 'Annotated.main()'",
    },
  ]);
});

test("Java nested static class with main marks the nested class without marking outer class", () => {
  const src = `public class Outer {
    static class InnerRunner {
        public static void main(String[] args) {}
    }
}
`;
  assert.deepEqual(findRunnableGutterLines(src, "java", "src/Outer.java"), [
    {
      line: 2,
      kind: "class",
      symbol: "Outer.InnerRunner",
      label: "Run 'Outer.InnerRunner.main()'",
    },
    {
      line: 3,
      kind: "method",
      symbol: "Outer.InnerRunner.main",
      label: "Run 'Outer.InnerRunner.main()'",
    },
  ]);
});

test("Java ignores commented, literal, invalid-signature, and call-site main occurrences", () => {
  const src = `class Fake {
    // public static void main(String[] args) {}
    /*
       class Ghost {
           public static void main(String[] args) {}
       }
    */
    String s = "public static void main(String[] args) {}";
    String block = """
        public class TextBlock {
            public static void main(String[] args) {}
        }
        """;
    private static void main(String[] args) {}
    public static void main(int count) {}
    void helper(String[] args) {
        main(args);
    }
}

interface NonRunnableInterface {
    void main(String[] args);
    default void notMain() {}
}
`;
  assert.deepEqual(findRunnableGutterLines(src, "java", "src/Fake.java"), []);
});

test("Java mid-typing unclosed brace keeps runnable class marker and single-line class dedups cleanly", () => {
  const unclosed = `public class Typing {
    public static void main(String[] args) {
        int x = 1;
`;
  assert.deepEqual(findRunnableGutterLines(unclosed, "java", "src/Typing.java"), [
    { line: 1, kind: "class", symbol: "Typing", label: "Run 'Typing.main()'" },
    {
      line: 2,
      kind: "method",
      symbol: "Typing.main",
      label: "Run 'Typing.main()'",
    },
  ]);

  const singleLine = `public class OneLine { public static void main(String[] args) {} }`;
  assert.deepEqual(
    findRunnableGutterLines(singleLine, "java", "src/OneLine.java"),
    [
      {
        line: 1,
        kind: "method",
        symbol: "OneLine.main",
        label: "Run 'OneLine.main()'",
      },
    ],
  );
});

test("C++ main variants get method gutter markers while headers, declarations, and literals are ignored", () => {
  const stdMain = `#include <iostream>
#include <string>

int main(int argc, char** argv) {
    return 0;
}
`;
  assert.deepEqual(findRunnableGutterLines(stdMain, "cpp", "src/main.cpp"), [
    { line: 4, kind: "method", symbol: "main", label: "Run 'main()'" },
  ]);

  const trailingMain = `#define RUNNER \\
  int main() {}

int main(); // forward declaration only

const char* raw = R"(
int main() { return 1; }
)";

[[maybe_unused]]
auto main() noexcept -> int {
    return 0;
}
`;
  assert.deepEqual(
    findRunnableGutterLines(trailingMain, "cpp", "src/part2.cc"),
    [{ line: 11, kind: "method", symbol: "main", label: "Run 'main()'" }],
  );

  // Header and non-code files produce no gutter run icons.
  assert.deepEqual(findRunnableGutterLines(stdMain, "cpp", "src/helpers.hpp"), []);
  assert.deepEqual(findRunnableGutterLines(stdMain, "java", "input.txt"), []);
});

test("Rust lifetime tokens ('a, 'static) do not swallow lines and JS/TS detects arrow main/part1/part2", () => {
  const rustWithLifetimes = `struct Slice<'a>(&'a str);

fn longest<'a, 'b>(x: &'a str, y: &'b str) -> &'a str {
    let ch = 'z';
    let esc = '\\n';
    if x.len() > y.len() { x } else { y }
}

pub async fn main() {
    println!("ready");
}

fn part1(input: &str) -> usize {
    input.len()
}
`;
  assert.deepEqual(findRunnableGutterLines(rustWithLifetimes, "rust", "src/main.rs"), [
    { line: 9, kind: "method", symbol: "main", label: "Run 'main()'" },
    { line: 13, kind: "method", symbol: "part1", label: "Run 'part1()'" },
  ]);

  const tsArrows = `const main = async (input: string): Promise<void> => {
  console.log(input);
};

export const part1 = () => 42;
const part2 = function () {
  return 7;
};
`;
  assert.deepEqual(findRunnableGutterLines(tsArrows, "typescript", "src/main.ts"), [
    { line: 1, kind: "method", symbol: "main", label: "Run 'main()'" },
    { line: 5, kind: "method", symbol: "part1", label: "Run 'part1()'" },
    { line: 6, kind: "method", symbol: "part2", label: "Run 'part2()'" },
  ]);
});

test("C#, JS/TS class-scoped Main/main, Python async def, and Rust crate-pub fn emit runnable targets", () => {
  const csClassMain = `using System;

public class Program
{
    public static void Main(string[] args)
    {
        Console.WriteLine("hello");
    }
}
`;
  assert.deepEqual(findRunnableGutterLines(csClassMain, "csharp", "Program.cs"), [
    { line: 3, kind: "class", symbol: "Program", label: "Run 'Program.Main()'" },
    { line: 5, kind: "method", symbol: "Program.Main", label: "Run 'Program.Main()'" },
  ]);

  const tsClassMain = `export class App {
  static async main(): Promise<void> {
    console.log("ts class main");
  }
}
`;
  assert.deepEqual(findRunnableGutterLines(tsClassMain, "typescript", "App.ts"), [
    { line: 1, kind: "class", symbol: "App", label: "Run 'App.main()'" },
    { line: 2, kind: "method", symbol: "App.main", label: "Run 'App.main()'" },
  ]);

  const pyAsyncMain = `async def main():
    print("async python")
`;
  assert.deepEqual(findRunnableGutterLines(pyAsyncMain, "python", "main.py"), [
    { line: 1, kind: "method", symbol: "main", label: "Run 'main()'" },
  ]);

  const rustCrateMain = `pub(crate) async fn main() {
    println!("rust crate");
}
`;
  assert.deepEqual(findRunnableGutterLines(rustCrateMain, "rust", "main.rs"), [
    { line: 1, kind: "method", symbol: "main", label: "Run 'main()'" },
  ]);
});
