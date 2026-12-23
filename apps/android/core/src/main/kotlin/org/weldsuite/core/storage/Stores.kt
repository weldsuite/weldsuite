package org.weldsuite.core.storage

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.edit
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Small key-value storage, so the session logic can be tested without Android. */
interface KeyValueStore {
    fun get(key: String): String?
    fun set(key: String, value: String)
    fun remove(key: String)
}

/** Non-secret values (the person's name, the workspace list) in the app's preferences. */
class PreferencesStore(context: Context, name: String = "weldsuite.cache") : KeyValueStore {
    private val prefs: SharedPreferences = context.getSharedPreferences(name, Context.MODE_PRIVATE)

    override fun get(key: String): String? = prefs.getString(key, null)

    override fun set(key: String, value: String) {
        prefs.edit { putString(key, value) }
    }

    override fun remove(key: String) {
        prefs.edit { remove(key) }
    }
}

/**
 * Secrets (refresh tokens), encrypted with an AES-GCM key that never leaves
 * the Android Keystore. A value that can't be decrypted reads as absent but
 * stays: the Keystore sometimes fails for a moment, and dropping the value
 * would then sign the person out for good. One that is really lost (the key
 * is gone, the data came from a backup) is replaced at the next sign-in.
 */
class SecureStore(context: Context, name: String = "weldsuite.secure") : KeyValueStore {
    private val prefs: SharedPreferences = context.getSharedPreferences(name, Context.MODE_PRIVATE)

    override fun get(key: String): String? {
        val stored = prefs.getString(key, null) ?: return null
        return try {
            retrying {
                val bytes = Base64.decode(stored, Base64.NO_WRAP)
                // Never a new key here: it would take the place of the one the value needs.
                val secretKey = existingKey() ?: return null
                val cipher = Cipher.getInstance(TRANSFORMATION)
                cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(TAG_BITS, bytes, 0, IV_BYTES))
                String(cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES), Charsets.UTF_8)
            }
        } catch (_: Exception) {
            null
        }
    }

    /** On disk when it returns: a refresh token has no second copy, and the app may be stopped right after. */
    override fun set(key: String, value: String) {
        val sealed = retrying {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, existingKey() ?: newKey())
            cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        }
        prefs.edit(commit = true) { putString(key, Base64.encodeToString(sealed, Base64.NO_WRAP)) }
    }

    override fun remove(key: String) {
        prefs.edit { remove(key) }
    }

    private fun existingKey(): SecretKey? {
        val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        return (keyStore.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey
    }

    private fun newKey(): SecretKey {
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val ALIAS = "org.weldsuite.secure-store.v1"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
        const val TAG_BITS = 128
    }
}

/** Runs [block] again after a short wait when it throws; the last try's exception goes to the caller. */
internal inline fun <T> retrying(tries: Int = 3, waitMs: Long = 50, block: () -> T): T {
    repeat(tries - 1) {
        try {
            return block()
        } catch (_: Exception) {
            Thread.sleep(waitMs)
        }
    }
    return block()
}

/** A [KeyValueStore] in memory, for tests. */
class MemoryStore : KeyValueStore {
    private val values = mutableMapOf<String, String>()

    override fun get(key: String): String? = values[key]

    override fun set(key: String, value: String) {
        values[key] = value
    }

    override fun remove(key: String) {
        values.remove(key)
    }
}
