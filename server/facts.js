// What went wrong in a session, read from the entries of its transcript.
import { callText } from "./seen.js"

// A command whose last part is one of these says "no match" or "different" with exit code 1; that is an answer, not an error.
const ASKING_COMMAND = /^\s*(?:\w+=\S*\s+)*(?:grep|egrep|rg|pgrep|diff|cmp|test|\[|\[\[|which|git diff|git grep)(?:\s|$)/
// His decision or the end of the process, not something the session did wrong.
const NOT_ITS_FAULT = /^(?:The user doesn't want to|\[Tool call interrupted|\[Request interrupted)|killed while Claude Code was shutting down/
const TEXT_LENGTH = 200
const LONGEST_TEST_LINE = 200

// Lines a test program prints about a failure. Prose, code and notes about tests don't have these forms.
const FAILED_TEST_LINES = [
    /^\s*(?:=+ )?(?:\d+ \w+, )*[1-9]\d* failed\b.* in [\d.]+ ?m?s/, // pytest
    /^\s*Tests:?\s+(?:\d+ \w+(?:,| \|) )*[1-9]\d* failed\b/, // jest, vitest
    /^(?:#|ℹ) fail [1-9]/, // node --test
    /\d+% tests passed, [1-9]\d* tests? failed out of \d+/, // ctest
    /^test result: FAILED\./, // cargo
    /^FAILED \((?:failures|errors)=/, // unittest
    /^\s*[1-9]\d* failing$/, // mocha
    /^\[ {2}FAILED {2}\] /, // googletest
    /^test cases:.*\| +[1-9]\d* failed/, // catch2, doctest
    /^(?:--- )?FAIL(?:ED)?(?::|\t| +\S+\.\w+(?:::|$))/, // go, unittest, jest, pytest
    /^CK FAIL\b/, // FlexCudaPT's checks inside Blender
    /^[^-*|#>"'`].*\s{1,2}FAILED$/, // FlexKernels' test programs
    /^[^-*|#>"'`]*(?<![:\d])\d+ pass(?:ed)?,? [1-9]\d* fail(?:ed)?\b(?! \d)/i, // counts of a test script
    /^[^-*|#>"'`]*\bpass(?:ed)?:? \d+,? fail(?:ed)?:? [1-9]/i,
]

// The same programs saying that all passed.
const PASSED_TEST_LINES = [
    /^\s*(?:=+ )?(?:\d+ \w+, )*\d+ passed\b.* in [\d.]+ ?m?s/,
    /^\s*Tests:?\s+\d+ passed\b/,
    /^(?:#|ℹ) fail 0$/,
    /100% tests passed, 0 tests failed/,
    /^test result: ok\./,
    /^OK(?: \(.*\))?$/,
    /^\[ {2}PASSED {2}\] [1-9]/,
    /^All tests passed \(/,
    /^[^-*|#>"'`]*(?<![:\d])[1-9]\d* pass(?:ed)?,? 0 fail(?:ed)?\b/i,
    /^[^-*|#>"'`]*\bpass(?:ed)?:? [1-9]\d*,? fail(?:ed)?:? 0\b/i,
    /^\S.* \d\S* \+- \S+ of [\d.]+$/, // FlexKernels' test programs
]

// A short copy: a slice would keep the whole output in memory.
const shorten = text => Buffer.from(text.trim().slice(0, TEXT_LENGTH)).toString()

const plain = content => typeof content === "string" ? content : (content ?? []).map(part => part.text ?? "").join("\n")

const findLine = (output, forms) => output.split("\n").find(line => line.length <= LONGEST_TEST_LINE && forms.some(form => form.test(line)))
export const failedTestLine = output => findLine(output, FAILED_TEST_LINES)
export const passedTestLine = output => findLine(output, PASSED_TEST_LINES)

export function failedCall(output, tool, command) {
    if (NOT_ITS_FAULT.test(output)) return null
    const code = output.match(/^Exit code (\d+)/)?.[1]
    if (code === "1" && ASKING_COMMAND.test(command.split(/[;\n]|&&|\|/).findLast(part => part.trim()) ?? "")) return null
    const lines = output.replace(/<\/?tool_use_error>/g, "").split("\n").filter(line => line.trim())
    return shorten(`${tool}: ${code ? `exit code ${code}${lines.length > 1 ? `, ${lines.at(-1).trim()}` : ""}` : lines[0] ?? "failed"}`)
}

// What one entry adds: {error, failedTest}, each a text or undefined, and {passedTest}, true when a run had no failure. calls remembers the tool calls still open.
export function readFacts(entry, calls) {
    if (entry.type === "assistant") {
        if (entry.isApiErrorMessage) return { error: shorten(plain(entry.message.content)) }
        for (const part of entry.message.content)
            if (part.type === "tool_use") calls.set(part.id, { tool: part.name, command: part.input?.command ?? "", text: callText(part.name, part.input) })
    }
    if (entry.type !== "user" || !Array.isArray(entry.message.content)) return {}
    const facts = {}
    for (const part of entry.message.content.filter(part => part.type === "tool_result")) {
        const { tool, command } = calls.get(part.tool_use_id) ?? { tool: "Tool", command: "" }
        const output = plain(part.content)
        calls.delete(part.tool_use_id)
        if (part.is_error) facts.error = failedCall(output, tool, command) ?? undefined
        if (tool !== "Bash" && tool !== "Tool") continue
        const line = failedTestLine(output)
        if (line) facts.failedTest = shorten(line)
        else if (passedTestLine(output)) facts.passedTest = true
    }
    return facts
}
