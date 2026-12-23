import AppAuth
import XCTest
@testable import WeldCore

/// Staying signed in: WeldID's refresh tokens work once, so each new one has
/// to be saved.
@MainActor
final class OidcSessionTests: XCTestCase {
    private let storageID = "oidc-session-tests"
    private var authKey: String { "weldsuite.oidc.\(storageID)" }
    private var profileKey: String { "weldsuite:oidc-profile:\(storageID)" }

    func testARefreshedTokenIsSaved() throws {
        let secrets = try signedInSecrets()
        defer { Cache().remove(profileKey) }
        let session = startedSession(secrets)
        XCTAssertEqual(session.person?.id, "usr_1")

        // What AppAuth does with the answer to a refresh.
        let state = try XCTUnwrap(session.authState)
        state.update(with: try tokens("rt-1"), error: nil)
        XCTAssertEqual(session.authState?.refreshToken, "rt-1")

        // The app was closed by iOS and starts again.
        let next = startedSession(secrets)
        XCTAssertEqual(next.person?.id, "usr_1")
        XCTAssertEqual(next.authState?.refreshToken, "rt-1")
    }

    func testARateLimitIsNotASignOut() throws {
        let secrets = try signedInSecrets()
        defer { Cache().remove(profileKey) }
        let session = startedSession(secrets)

        let state = try XCTUnwrap(session.authState)
        state.update(withAuthorizationError: tokenError(.other))
        session.setActiveWorkspace("ws_1")

        let next = startedSession(secrets)
        XCTAssertEqual(next.person?.id, "usr_1")
        XCTAssertEqual(next.authState?.refreshToken, "rt-0")
    }

    func testOnlyARefusedRefreshTokenEndsTheSession() {
        XCTAssertTrue(refusesSession(tokenError(.invalidGrant)))
        XCTAssertTrue(refusesSession(tokenError(.invalidClient)))
        XCTAssertFalse(refusesSession(tokenError(.other)))
        XCTAssertFalse(refusesSession(NSError(domain: OIDGeneralErrorDomain, code: OIDErrorCode.networkError.rawValue)))
        XCTAssertFalse(refusesSession(nil))
    }

    func testASessionThatCannotBeReadIsStillThereAtTheNextStart() throws {
        let secrets = try signedInSecrets()
        defer { Cache().remove(profileKey) }

        secrets.isReadable = false
        XCTAssertNil(startedSession(secrets).person)

        secrets.isReadable = true
        XCTAssertEqual(startedSession(secrets).person?.id, "usr_1")
    }

    // MARK: - Helpers

    private func startedSession(_ secrets: MemorySecrets) -> OidcSession {
        let session = OidcSession(
            settings: OidcSettings(
                issuer: URL(string: "https://auth.weldsuite.eu")!,
                clientID: "weldsuite-mobile",
                scopes: ["openid", "offline_access"]
            ),
            redirectURL: URL(string: "weldchat://sso-callback")!,
            storageID: storageID,
            keychain: secrets,
            loadWorkspaces: { _ in nil }
        )
        session.start()
        return session
    }

    /// The storage of someone who signed in earlier, with refresh token `rt-0`.
    private func signedInSecrets() throws -> MemorySecrets {
        let state = OIDAuthState(authorizationResponse: authorization(), tokenResponse: try tokens("rt-0"))
        let secrets = MemorySecrets()
        secrets.set(try NSKeyedArchiver.archivedData(withRootObject: state, requiringSecureCoding: true), for: authKey)
        let profile = """
        {"person":{"id":"usr_1","name":"Ann"},"workspaces":[{"id":"ws_1","name":"Acme"}],"activeWorkspaceID":"ws_1","directoryAt":1}
        """
        Cache().set(Data(profile.utf8), for: profileKey)
        return secrets
    }

    private func authorization() -> OIDAuthorizationResponse {
        let request = OIDAuthorizationRequest(
            configuration: OIDServiceConfiguration(
                authorizationEndpoint: URL(string: "https://auth.weldsuite.eu/authorize")!,
                tokenEndpoint: URL(string: "https://auth.weldsuite.eu/token")!
            ),
            clientId: "weldsuite-mobile",
            clientSecret: nil,
            scopes: ["openid", "offline_access"],
            redirectURL: URL(string: "weldchat://sso-callback")!,
            responseType: OIDResponseTypeCode,
            additionalParameters: nil
        )
        return OIDAuthorizationResponse(request: request, parameters: ["code": "code" as NSString])
    }

    private func tokens(_ refreshToken: String) throws -> OIDTokenResponse {
        OIDTokenResponse(
            request: try XCTUnwrap(authorization().tokenExchangeRequest()),
            parameters: [
                "access_token": "at" as NSString,
                "token_type": "Bearer" as NSString,
                "expires_in": 3600 as NSNumber,
                "refresh_token": refreshToken as NSString,
            ]
        )
    }

    private func tokenError(_ code: OIDErrorCodeOAuthToken) -> NSError {
        NSError(domain: OIDOAuthTokenErrorDomain, code: code.rawValue)
    }
}

private final class MemorySecrets: SecretStore {
    private var values: [String: Data] = [:]
    var isReadable = true

    func data(for key: String) -> Data? { isReadable ? values[key] : nil }
    func set(_ data: Data, for key: String) { values[key] = data }
    func remove(_ key: String) { values[key] = nil }
}
