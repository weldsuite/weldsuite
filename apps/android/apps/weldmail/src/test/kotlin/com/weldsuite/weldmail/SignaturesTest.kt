package com.weldsuite.weldmail

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SignaturesTest {
    private fun signature(
        id: String,
        name: String = id,
        content: String = "<p>$id</p>",
        isDefault: Boolean = false,
        isPersonal: Boolean = true,
        accountIds: List<String> = emptyList(),
        includeInReplies: Boolean = true,
        includeInForwards: Boolean = true,
        position: SignaturePosition = SignaturePosition.ABOVE,
        isCompany: Boolean = false,
    ) = MailSignature(id, name, content, isDefault, isPersonal, accountIds, includeInReplies, includeInForwards, position, isCompany)

    @Test
    fun aSignatureForSpecificPeopleBeatsTheCompanysAsTheServerPicks() {
        val company = signature("company", isDefault = true, isPersonal = false, isCompany = true)
        val team = signature("team", isDefault = true, isPersonal = false)
        assertEquals("team", Signatures.pickDefault(listOf(company, team), "acc_1", SignatureMode.NEW)?.id)
        assertEquals("team", Signatures.pickDefault(listOf(team, company), "acc_1", SignatureMode.NEW)?.id)
    }

    @Test
    fun aSignatureWithNoMailboxesIsForEveryMailbox() {
        assertTrue(Signatures.appliesTo(signature("a"), "acc_1"))
        assertTrue(Signatures.appliesTo(signature("a"), null))
        assertTrue(Signatures.appliesTo(signature("a", accountIds = listOf("acc_1")), "acc_1"))
        assertFalse(Signatures.appliesTo(signature("a", accountIds = listOf("acc_1")), "acc_2"))
        assertFalse(Signatures.appliesTo(signature("a", accountIds = listOf("acc_1")), null))
    }

    @Test
    fun thePickerOffersTheMailboxsSignaturesTheirOwnFirst() {
        val list = listOf(
            signature("company", name = "Company", isPersonal = false),
            signature("other", name = "other box", accountIds = listOf("acc_2")),
            signature("b", name = "beta"),
            signature("a", name = "Alpha"),
        )
        assertEquals(listOf("a", "b", "company"), Signatures.forAccount(list, "acc_1").map { it.id })
    }

    @Test
    fun theDefaultIsTheOwnMailboxSpecificOneFirst() {
        val list = listOf(
            signature("shared-all", isDefault = true, isPersonal = false),
            signature("shared-box", isDefault = true, isPersonal = false, accountIds = listOf("acc_1")),
            signature("own-all", isDefault = true),
            signature("own-box", isDefault = true, accountIds = listOf("acc_1")),
            signature("not-default", accountIds = listOf("acc_1")),
        )
        assertEquals("own-box", Signatures.pickDefault(list, "acc_1", SignatureMode.NEW)?.id)
        assertEquals("own-all", Signatures.pickDefault(list.filterNot { it.id == "own-box" }, "acc_1", SignatureMode.NEW)?.id)
        assertEquals("shared-box", Signatures.pickDefault(list.filter { !it.isPersonal }, "acc_1", SignatureMode.NEW)?.id)
        assertEquals("shared-all", Signatures.pickDefault(list.filter { !it.isPersonal }, "acc_2", SignatureMode.NEW)?.id)
        assertNull(Signatures.pickDefault(listOf(signature("x")), "acc_1", SignatureMode.NEW))
        assertNull(Signatures.pickDefault(emptyList(), "acc_1", SignatureMode.NEW))
    }

    @Test
    fun repliesAndForwardsOnlyGetASignatureThatAllowsThem() {
        val list = listOf(
            signature("no-replies", isDefault = true, includeInReplies = false),
            signature("no-forwards", isDefault = true, isPersonal = false, includeInForwards = false),
        )
        assertEquals("no-replies", Signatures.pickDefault(list, "acc_1", SignatureMode.NEW)?.id)
        assertEquals("no-forwards", Signatures.pickDefault(list, "acc_1", SignatureMode.REPLY)?.id)
        assertEquals("no-replies", Signatures.pickDefault(list, "acc_1", SignatureMode.FORWARD)?.id)
        assertNull(Signatures.pickDefault(list.take(1), "acc_1", SignatureMode.REPLY))
        assertEquals(SignatureMode.REPLY, SignatureMode.of(ComposeMode.REPLY_ALL))
        assertEquals(SignatureMode.FORWARD, SignatureMode.of(ComposeMode.FORWARD))
    }

    @Test
    fun switchingMailboxKeepsAChoiceMadeByHand() {
        val one = signature("one", isDefault = true, accountIds = listOf("acc_1"))
        val two = signature("two", isDefault = true, accountIds = listOf("acc_2"))
        val everywhere = signature("everywhere")
        val list = listOf(one, two, everywhere)
        // Not touched: the new mailbox's default.
        assertEquals(two, Signatures.afterAccountChange(one, false, list, "acc_2", SignatureMode.NEW))
        // Picked by hand and usable there too: kept.
        assertEquals(everywhere, Signatures.afterAccountChange(everywhere, true, list, "acc_2", SignatureMode.NEW))
        // "No signature" by hand: stays off.
        assertNull(Signatures.afterAccountChange(null, true, list, "acc_2", SignatureMode.NEW))
        // Picked by hand but not for that mailbox: the mailbox's default.
        assertEquals(two, Signatures.afterAccountChange(one, true, list, "acc_2", SignatureMode.NEW))
    }

    @Test
    fun signatureHtmlReadsAsText() {
        assertEquals(
            "Jane Doe\nSales · Acme & Co\n<jane@acme.com>",
            Signatures.plainText("<p>Jane <b>Doe</b></p>\n  <p>Sales · Acme &amp; Co<br>&lt;jane@acme.com&gt;</p>"),
        )
        assertEquals("Line one\n\nLine two", Signatures.plainText("<div>Line one</div><div><br></div><div>Line two</div>"))
        assertEquals("- one\n- two", Signatures.plainText("<ul><li>one</li><li>two</li></ul>"))
        assertEquals("Jane Phone", Signatures.plainText("<table><tr><td>Jane</td><td>Phone</td></tr></table>"))
        assertEquals("a b c é", Signatures.plainText("a&nbsp;b&#160;c &#xE9;"))
        assertEquals("&lt; stays, &copy; too", Signatures.plainText("&amp;lt; stays, &copy; too"))
        assertEquals("Hi", Signatures.plainText("<style>p { color: red }</style><!-- note --><p>Hi</p>"))
        assertEquals("", Signatures.plainText(""))
    }

    @Test
    fun theBlockIsMarkedAndSanitized() {
        val block = Signatures.blockHtml(signature("sig_\"1", content = "<p onclick=\"x()\">Jane</p><script>bad()</script>"))
        assertEquals("<div data-weld-signature=\"sig_&quot;1\"><br><p>Jane</p></div>", block)
        assertEquals("\n\n-- \nJane", Signatures.plainSuffix(signature("s", content = "<p>Jane</p>")))
    }

    @Test
    fun aDraftKeepsTheSignatureBlock() {
        val sig = signature("s", content = "<p>Jane</p>")
        assertEquals("<p>Hi</p>" to true, Signatures.draftBody("<p>Hi</p>", "Hi", null))
        assertEquals("Hi" to false, Signatures.draftBody("", "Hi", null))
        assertEquals("<p>Hi</p>${Signatures.blockHtml(sig)}" to true, Signatures.draftBody("<p>Hi</p>", "Hi", sig))
        assertEquals("a &lt;b&gt;<br>c${Signatures.blockHtml(sig)}" to true, Signatures.draftBody("", "a <b>\nc", sig))
    }

    @Test
    fun theManageLinkOpensTheWebSettings() {
        assertEquals("https://app.weldsuite.eu/settings/apps/weldmail?tab=signatures", Signatures.manageUrl("https://app.weldsuite.eu/"))
    }

    @Test
    fun aSentMailCarriesTheSignatureAboveTheQuote() {
        val sig = signature("s", content = "<p>Jane</p>")
        val payload = MailLogic.sendPayload(
            listOf("a@b.com"), emptyList(), emptyList(), "Re: x", "Hi", "<p>Hi</p>", "\n\nQUOTE", emptyList(), null,
            null, emptyList(), "(No subject)", signature = sig,
        )
        val block = Signatures.blockHtml(sig)
        assertEquals("<p>Hi</p>$block<div><br><br>QUOTE</div>", payload.htmlBody)
        assertEquals("Hi\n\n-- \nJane\n\nQUOTE", payload.body)
    }

    @Test
    fun aBelowSignatureGoesUnderTheQuote() {
        val sig = signature("s", content = "<p>Jane</p>", position = SignaturePosition.BELOW)
        val payload = MailLogic.sendPayload(
            listOf("a@b.com"), emptyList(), emptyList(), "Re: x", "Hi", "<p>Hi</p>", "\n\nQUOTE", emptyList(), null,
            null, emptyList(), "(No subject)", signature = sig,
        )
        assertEquals("<p>Hi</p><div><br><br>QUOTE</div>${Signatures.blockHtml(sig)}", payload.htmlBody)
        assertEquals("Hi\n\nQUOTE\n\n-- \nJane", payload.body)

        // Nothing quoted: below is the same as above.
        val fresh = MailLogic.sendPayload(
            listOf("a@b.com"), emptyList(), emptyList(), "S", "Hi", "<p>Hi</p>", "", emptyList(), null,
            null, emptyList(), "(No subject)", signature = sig,
        )
        assertEquals("<p>Hi</p>${Signatures.blockHtml(sig)}", fresh.htmlBody)
        assertEquals("Hi\n\n-- \nJane", fresh.body)
    }

    @Test
    fun aSignatureOnlyMailIsStillEmptyAndSendsJustTheSignature() {
        val sig = signature("s", content = "<p>Jane</p>")
        assertTrue(MailLogic.hasNoBody("", "", 0))
        val payload = MailLogic.sendPayload(
            listOf("a@b.com"), emptyList(), emptyList(), "S", "", "", "", emptyList(), null,
            null, emptyList(), "(No subject)", signature = sig,
        )
        assertEquals(Signatures.blockHtml(sig), payload.htmlBody)
        assertEquals("-- \nJane", payload.body)
    }

    @Test
    fun withoutASignatureTheBodyIsAsBefore() {
        val payload = MailLogic.sendPayload(
            listOf("a@b.com"), emptyList(), emptyList(), "S", "Hi", "<p>Hi</p>", "", emptyList(), null,
            null, emptyList(), "(No subject)", signature = null,
        )
        assertEquals("<p>Hi</p>", payload.htmlBody)
        assertNull(payload.body)
    }
}
