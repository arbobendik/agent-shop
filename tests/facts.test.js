import assert from "node:assert/strict"
import { test } from "node:test"
import { failedCall, failedTestLine, passedTestLine } from "../server/facts.js"

test("a test program's own words count as a failed test", () => {
    for (const line of [
        "=========== 2 failed, 10 passed in 3.21s ===========",
        "FAILED tests/test_base.py::test_export - AssertionError",
        "# fail 3",
        "ℹ fail 1",
        "67% tests passed, 1 tests failed out of 3",
        "test result: FAILED. 3 passed; 1 failed; 0 ignored",
        "Tests:       1 failed, 4 passed, 5 total",
        "CK FAIL viewport",
        "block 19 rc 0 09:14:44 pass 32 fail 3 done 1",
        "glass sphere roughness 0.25  0.98572 +- 0.00051 of 1.00000  FAILED",
    ]) assert.equal(failedTestLine(`before\n${line}\nafter`), line)
})

test("code, prose and good results don't", () => {
    for (const line of [
        "            return fail;",
        'printf("%s%s\\n", name, ok ? "" : "  FAILED");',
        "- Fix the case where 3 tests failed last week.",
        "fail 0",
        "# fail 0",
        "varying OPTIX fix rc 124 01:19:02 PASS 9 FAIL 0 done 0",
        "clip-OPTIX-fix.log: 14 pass 0 fail",
        "3 out of 3 hunks FAILED -- saving rejects to file src/walk.slang.rej",
        "Failed to fetch models from openAI API",
    ]) assert.equal(failedTestLine(line), undefined)
    for (const line of ["# fail 0", "===== 10 passed in 3.21s =====", "14 pass 0 fail", "OK (skipped=2)"]) assert.equal(passedTestLine(line), line)
    assert.equal(passedTestLine("0 pass 0 fail"), undefined)
})

test("a failed call is an error, a search without a match isn't", () => {
    assert.equal(failedCall("Exit code 2\nls: cannot access 'x'", "Bash", "ls x"), "Bash: exit code 2, ls: cannot access 'x'")
    assert.equal(failedCall("Exit code 1", "Bash", "date; cat log | grep -c done"), null)
    assert.equal(failedCall("Exit code 2\ngrep: x: No such file", "Bash", "grep a x"), "Bash: exit code 2, grep: x: No such file")
    assert.equal(failedCall("The user doesn't want to proceed with this tool use.", "Bash", "rm x"), null)
})
