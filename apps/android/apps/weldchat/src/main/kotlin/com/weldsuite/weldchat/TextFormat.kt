package com.weldsuite.weldchat

/**
 * The inline formats a message can carry, written as markdown-style markers
 * around the text: what the composer's format buttons add and what message
 * text renders. The same five as iOS's `TextFormat`.
 */
enum class TextFormat(val marker: String) {
    Bold("**"),
    Italic("*"),
    Underline("__"),
    Strikethrough("~~"),
    Code("`"),
}
