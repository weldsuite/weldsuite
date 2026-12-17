import Foundation
import WeldCore

/// A failed call: the API error, and the server's own message when it sent one.
struct CRMFailure: Error, Equatable {
    let api: APIError
    let message: String?

    /// What to tell the person: the server's message for a refusal it
    /// explained (a 4xx with a code), else `fallback`.
    func text(fallback: String) -> String {
        if let message, !message.trimmed.isEmpty, api.code != nil,
           let status = api.status, (400 ... 499).contains(status) {
            return message
        }
        return fallback
    }

    /// The server's message for a refusal it explained, else the generic words.
    var text: String { text(fallback: apiErrorMessage(api)) }

    static func from(_ error: Error) -> CRMFailure {
        if let failure = error as? CRMFailure { return failure }
        if let duplicate = error as? DuplicatePersonError {
            return CRMFailure(api: APIError(status: 409, code: nil), message: duplicate.message)
        }
        return CRMFailure(api: APIError.from(error), message: nil)
    }

    /// A call that never reached the server.
    static let unreachable = CRMFailure(api: APIError(status: nil, code: nil), message: nil)
    /// An answer the app couldn't read.
    static let unreadable = CRMFailure(api: APIError(status: 0, code: nil), message: nil)
}

/// `createPerson` refused a second person with the same email; `existingPersonID` has it.
struct DuplicatePersonError: Error, Equatable {
    let existingPersonID: String
    let message: String?
}

/// The calls the generated client can't make as WeldCRM needs them, with the
/// same headers as the generated client (the bearer token, `X-Weld-App`,
/// `X-Weld-Workspace`; a 401 refreshes the token once). `CrmRawApi` in the
/// Android app:
///
/// - a record's `customFields`, an audit entry's `changes` and a sequence
///   step's `config` are free-form JSON the spec leaves out (see
///   `weldcrm.yaml`), so those reads answer JSON and the generated types read
///   the rest;
/// - updates send `null` to clear a field, which the generated inputs never
///   send, so they're built by hand;
/// - `createPerson`'s 409 names the person who has the email in
///   `error.details.existingPersonId`, which the generated error type drops;
/// - the storage broker's upload ticket is undescribed;
/// - a custom field's `required` flag is read here too, so the app doesn't
///   depend on how the generator escapes that name.
@MainActor
struct CRMRaw {
    let env: AppEnvironment

    /// The answer, whatever its status; throws only when the server wasn't reached.
    func exchange(_ method: String, _ path: String, body: [String: Any]? = nil) async throws -> (data: Data, status: Int) {
        let base = env.serverURL.absoluteString.hasSuffix("/") ? env.serverURL.absoluteString : env.serverURL.absoluteString + "/"
        guard let root = URL(string: base), let url = URL(string: path, relativeTo: root) else { throw CRMFailure.unreadable }
        let payload: Data?
        do {
            payload = try body.map { try JSONSerialization.data(withJSONObject: $0) }
        } catch {
            throw CRMFailure.unreadable
        }
        let workspace = env.session?.activeWorkspaceID
        let appCode = env.app.code
        func request(_ token: String?) -> URLRequest {
            var request = URLRequest(url: url)
            request.httpMethod = method
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            request.setValue(appCode, forHTTPHeaderField: "X-Weld-App")
            if let workspace { request.setValue(workspace, forHTTPHeaderField: "X-Weld-Workspace") }
            if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
            if let payload {
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.httpBody = payload
            }
            return request
        }
        let token = await env.session?.token()
        var answer = try await perform(request(token))
        if answer.status == 401, token != nil, let fresh = await env.session?.refreshedToken() {
            answer = try await perform(request(fresh))
        }
        return answer
    }

    /// The body of an answer that must succeed; a `CRMFailure` with the server's code and message otherwise.
    func send(_ method: String, _ path: String, body: [String: Any]? = nil) async throws -> Data {
        let answer = try await exchange(method, path, body: body)
        guard (200 ..< 300).contains(answer.status) else { throw Self.failure(status: answer.status, data: answer.data) }
        return answer.data
    }

    /// PUTs `bytes` to a presigned URL: the token in the URL is the
    /// credential, so the upload takes no session header.
    func upload(_ bytes: Data, contentType: String, to url: URL) async throws {
        var put = URLRequest(url: url)
        put.httpMethod = "PUT"
        put.setValue(contentType, forHTTPHeaderField: "Content-Type")
        let status: Int
        do {
            let (_, response) = try await URLSession.shared.upload(for: put, from: bytes)
            status = (response as? HTTPURLResponse)?.statusCode ?? 0
        } catch {
            throw CRMFailure.unreachable
        }
        guard (200 ..< 300).contains(status) else { throw CRMFailure(api: APIError(status: status, code: nil), message: nil) }
    }

    private func perform(_ request: URLRequest) async throws -> (data: Data, status: Int) {
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
        } catch {
            throw CRMFailure.unreachable
        }
    }

    // MARK: Reading answers

    /// `{ "error": { "code", "message" } }` as a failure.
    nonisolated static func failure(status: Int, data: Data) -> CRMFailure {
        let error = errorObject(data)
        return CRMFailure(api: APIError(status: status, code: error?["code"] as? String), message: error?["message"] as? String)
    }

    /// The `error` object of a refusal.
    nonisolated static func errorObject(_ data: Data) -> [String: Any]? {
        object(data)?["error"] as? [String: Any]
    }

    nonisolated static func object(_ data: Data) -> [String: Any]? {
        (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    /// `data.customFields` of a record read as JSON.
    nonisolated static func customFields(_ data: Data) -> CustomFieldValues {
        guard let record = object(data)?["data"] as? [String: Any],
              let fields = record["customFields"] as? [String: Any] else { return [:] }
        return fields.mapValues { JSONValue(any: $0) }
    }

    /// `data.id` of an answer.
    nonisolated static func id(_ data: Data) throws -> String {
        guard let record = object(data)?["data"] as? [String: Any], let id = record["id"] as? String else { throw CRMFailure.unreadable }
        return id
    }

    /// A generated type read from raw JSON (the spec has no dates or closed objects, so a plain decoder reads it).
    nonisolated static func decode<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            throw CRMFailure.unreadable
        }
    }

    /// One path segment, percent-encoded.
    nonisolated static func segment(_ value: String) -> String {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/?#")
        return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
    }

    /// One query value, percent-encoded.
    nonisolated static func queryValue(_ value: String) -> String {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&=+?#")
        return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
    }
}

/// `GET /api/custom-fields`, read here (see `CRMRaw`).
struct RawCustomFieldList: Decodable {
    let data: [RawCustomField]
}

struct RawCustomField: Decodable {
    struct Option: Decodable {
        let label: String?
        let value: String?
        let color: String?
    }

    let id: String
    let slug: String
    let name: String
    let fieldType: String
    let isRequired: Bool?
    let options: [Option]?

    enum CodingKeys: String, CodingKey {
        case id, slug, name, fieldType, options
        case isRequired = "required"
    }
}
