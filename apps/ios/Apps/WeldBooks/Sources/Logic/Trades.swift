import Foundation

/// What a company does, read from its name: the icon and colour of a customer
/// or supplier without a picture of its own ("Bakkerij de Korenbloem" a
/// croissant, "Kade Hosting" a server).
struct Trade: Equatable, Sendable {
    /// A Lucide icon in the asset catalog, without `lucide-`.
    let icon: String
    let color: UInt32
    /// Found anywhere in the name, as Dutch and German write a trade inside a longer word.
    let parts: [String]
    /// Only as words of their own: short, or part of words that mean something else.
    let words: [String]

    init(_ icon: String, _ color: UInt32, _ parts: [String], words: [String] = []) {
        self.icon = icon
        self.color = color
        self.parts = parts
        self.words = words
    }

    /// The trade in `name`: the one named first, and of two that start together the
    /// longer ("koffiebar" is coffee). Lowercase without accents, as the lists below.
    static func of(_ name: String) -> Trade? {
        let text = name.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).lowercased()
        let words = text.split { !$0.isLetter && !$0.isNumber }
        var found: (trade: Trade, start: String.Index, length: Int)?
        func keep(_ trade: Trade, _ start: String.Index, _ length: Int) {
            if let best = found, (best.start, -best.length) <= (start, -length) { return }
            found = (trade, start, length)
        }
        for trade in all {
            for part in trade.parts {
                if let range = text.range(of: part) { keep(trade, range.lowerBound, part.count) }
            }
            for word in words where trade.words.contains(String(word)) {
                keep(trade, word.startIndex, word.count)
            }
        }
        return found?.trade
    }

    /// Whether `name` is a company's, though not of what kind: a legal form, a sign
    /// or number in it, or one word.
    static func isCompany(_ name: String) -> Bool {
        let words = name.lowercased().split(separator: " ").map { $0.filter { $0.isLetter || $0.isNumber } }.filter { !$0.isEmpty }
        return words.count < 2
            || name.contains { "&+@".contains($0) || $0.isNumber }
            || words.contains { legalForms.contains($0) }
    }

    private static let legalForms: Set<String> = [
        "bv", "nv", "vof", "cv", "stichting", "vereniging", "cooperatie", "coöperatie", "holding", "groep", "group", "inc", "llc", "ltd",
        "corp", "co", "company", "plc", "gmbh", "ag", "kg", "ug", "ohg", "sa", "sas", "sarl", "srl", "sl", "spa", "bvba", "partners", "sons", "zonen",
    ]

    private static let blue: UInt32 = 0x3B82F6
    private static let sky: UInt32 = 0x0EA5E9
    private static let cyan: UInt32 = 0x06B6D4
    private static let teal: UInt32 = 0x14B8A6
    private static let green: UInt32 = 0x22C55E
    private static let amber: UInt32 = 0xF59E0B
    private static let orange: UInt32 = 0xF97316
    private static let red: UInt32 = 0xEF4444
    private static let pink: UInt32 = 0xEC4899
    private static let violet: UInt32 = 0x7C3AED
    private static let indigo: UInt32 = 0x4F46E5

    /// Trades in Dutch, English, German, French and Spanish. No word that is a common
    /// surname too ("Bakker", "Smit", "Baker"): that would give people a trade.
    static let all: [Trade] = [
        // Food and drink
        Trade("croissant", orange, ["bakkerij", "bakery", "patisserie", "banket", "backerei", "boulangerie", "panaderia", "broodje"]),
        Trade("coffee", teal, ["koffie", "coffee", "espresso", "kaffee", "cafe", "barista", "theehuis", "roaster"]),
        Trade("beer", amber, ["brouwer", "brewery", "brewing", "brauerei", "brasserie", "biercafe", "slijterij"], words: ["pub", "beer", "bier", "tavern"]),
        Trade("wine", red, ["wijnhuis", "wijnhandel", "wijnbar", "winery", "vineyard", "weingut", "bodega"], words: ["wijn", "wijnen", "wine", "wines", "bar"]),
        Trade("ice-cream-cone", pink, ["ijssalon", "gelato", "gelateria", "ice cream", "eisdiele", "heladeria"]),
        Trade("pizza", red, ["pizz"]),
        Trade("fish", sky, ["vishandel", "viswinkel", "visrestaurant", "seafood", "fischmarkt", "poissonnerie", "sushi"]),
        Trade("beef", red, ["slagerij", "butcher", "metzgerei", "boucherie", "carniceria", "steakhouse"]),
        Trade("utensils", red, ["restaurant", "lunchroom", "lunch", "eetcafe", "eethuis", "catering", "bistro", "cafetaria", "snackbar", "diner", "traiteur", "kitchen", "restaurante"], words: ["grill"]),
        Trade("shopping-cart", green, ["supermarkt", "supermarket", "supermarche", "supermercado", "albert heijn", "kruidenier", "grocer", "groothandel"], words: ["jumbo", "lidl", "aldi", "plus", "spar", "rewe", "edeka", "carrefour", "walmart", "costco"]),
        // Staying and travelling
        Trade("bed-double", blue, ["hotel", "hostel", "pension", "resort", "bed and breakfast", "b&b", "auberge", "airbnb", "booking.com"], words: ["motel", "inn"]),
        Trade("train-front", amber, ["spoorweg", "railway", "treinreizen", "deutsche bahn", "eurostar"], words: ["ns", "trein", "train", "sncf", "amtrak"]),
        Trade("plane", cyan, ["reisbureau", "reizen", "travel", "airline", "airways", "luchthaven", "airport", "reiseburo", "touring", "transavia"], words: ["klm", "tours"]),
        Trade("ship", sky, ["scheepvaart", "scheepswerf", "rederij", "jachthaven", "shipyard", "marina", "watersport"]),
        // Buying and making
        Trade("flower-2", pink, ["bloemist", "bloemen", "florist", "flowers", "fleuriste", "blumen", "floristeria", "bloembinder"]),
        Trade("scissors", violet, ["kapper", "kapsalon", "barber", "hairdress", "friseur", "coiffeur", "peluqueria", "haarstudio"], words: ["hair"]),
        Trade("sparkles", cyan, ["schoonmaak", "cleaning", "reinigung", "nettoyage", "limpieza", "glazenwasser", "schoonheid", "beauty", "nagelstudio"]),
        Trade("shirt", violet, ["kleding", "fashion", "boutique", "textiel", "textile", "clothing", "apparel", "wasserij", "laundry", "stomerij", "schoenen"], words: ["mode"]),
        Trade("gem", violet, ["juwelier", "jewel", "goudsmid", "bijou", "joyeria"]),
        Trade("glasses", indigo, ["opticien", "optiek", "optician", "eyewear", "optiker", "brillen"]),
        Trade("sofa", amber, ["meubel", "furniture", "interieur", "interior", "mobel", "woonwinkel", "stoffeerder"], words: ["ikea", "wonen"]),
        Trade("shopping-bag", orange, ["winkel", "webshop", "warenhuis", "coolblue", "amazon", "retail"], words: ["bol", "shop", "store", "hema", "action"]),
        Trade("book-open", indigo, ["boekhandel", "bookshop", "bookstore", "librairie", "bibliotheek", "library", "buchhandlung", "libreria"], words: ["books", "boeken"]),
        Trade("notebook", amber, ["papier", "paper", "kantoorartikelen", "stationery", "office supplies", "papeterie"]),
        Trade("printer", violet, ["drukkerij", "drukwerk", "druckerei", "imprimerie", "imprenta", "reclamebord"], words: ["print", "prints", "printing", "copy"]),
        Trade("hammer", amber, ["bouwbedrijf", "aannemer", "timmerbedrijf", "timmerwerk", "timmerfabriek", "construction", "contractor", "builders", "bauunternehmen", "renovatie", "verbouw", "klusbedrijf", "carpentry", "menuiserie", "dakdekker", "bouwmarkt"], words: ["bouw", "gamma"]),
        Trade("paint-roller", pink, ["schildersbedrijf", "schilderwerk", "stukadoor", "painting", "malerbetrieb", "verfwinkel"]),
        Trade("wrench", blue, ["loodgieter", "installatie", "plumb", "klempner", "plomberie", "onderhoud", "maintenance", "reparatie", "repair", "monteur", "metaalbewerking"]),
        Trade("factory", indigo, ["fabriek", "factory", "manufactur", "industrie", "industry", "fabrik", "machine", "engineering", "staalbouw", "kunststof"]),
        Trade("package", violet, ["bezorg", "postnl", "pakket", "verpakking", "packaging", "parcel", "koerier", "courier"], words: ["dhl", "ups", "dpd", "gls", "fedex"]),
        Trade("truck", blue, ["transport", "logistiek", "logistic", "spedition", "verhuisbedrijf", "verhuizing", "movers", "opslag"]),
        Trade("bike", green, ["fiets", "bicycle", "fahrrad", "rijwiel", "cycling"], words: ["bike", "bikes", "velo"]),
        Trade("fuel", red, ["tankstation", "petrol", "gas station", "tankstelle", "totalenergies"], words: ["shell", "bp", "esso", "tango", "tinq", "texaco"]),
        Trade("car", blue, ["autobedrijf", "autogarage", "garage", "autohuis", "automotive", "autoverhuur", "carwash", "car wash", "car rental", "rijschool", "autowerkplaats", "autohaus", "parkeer", "parking", "q-park", "taxi"], words: ["auto", "autos", "cars", "uber"]),
        // Health and care
        Trade("smile", cyan, ["tandarts", "tandheel", "tandtechn", "mondzorg", "orthodont", "dental", "dentist", "zahnarzt", "dentaire", "dentista"]),
        Trade("paw-print", orange, ["dierenarts", "dierenkliniek", "dierenwinkel", "veterinar", "pet shop", "hondenuitlaat", "tierarzt", "manege"]),
        Trade("pill", green, ["apotheek", "pharma", "apotheke", "farmacia", "drogist"], words: ["kruidvat", "etos"]),
        Trade("stethoscope", teal, ["huisarts", "kliniek", "clinic", "medisch", "medical", "ziekenhuis", "hospital", "dokter", "doctor", "arztpraxis"]),
        Trade("heart-pulse", red, ["fysio", "physio", "therap", "zorg", "healthcare", "wellness", "massage", "psycholo", "verpleeg", "care home"], words: ["care", "health"]),
        Trade("dumbbell", indigo, ["sportschool", "fitness", "crossfit", "sportclub", "personal train", "yoga", "pilates", "sportcentrum"], words: ["gym", "sport", "sports"]),
        Trade("baby", pink, ["kinderopvang", "kinderdagverblijf", "daycare", "childcare", "kindergarten", "creche"]),
        // Culture, learning and media
        Trade("drama", violet, ["cultuur", "theater", "theatre", "schouwburg", "museum", "kunst", "gallery", "galerie", "culture", "kultur", "teatro"]),
        Trade("clapperboard", red, ["bioscoop", "cinema", "filmproduc", "video", "filmhuis"], words: ["film", "films"]),
        Trade("camera", pink, ["foto", "photo"]),
        Trade("music", violet, ["muziek", "music", "orkest", "orchestra", "festival", "concert"]),
        Trade("palette", pink, ["ontwerp", "grafisch", "graphic", "creative", "creatief", "branding"], words: ["design", "designs", "atelier"]),
        Trade("megaphone", orange, ["marketing", "reclame", "advertis", "communicatie", "publicity", "werbeagentur"], words: ["media", "pr"]),
        Trade("newspaper", indigo, ["uitgeverij", "publish", "krant", "magazine", "journal", "verlag", "editorial"]),
        Trade("graduation-cap", indigo, ["school", "college", "universit", "academie", "academy", "opleiding", "training", "onderwijs", "education", "ecole", "schule", "escuela", "cursus"]),
        Trade("church", amber, ["kerk", "church", "parochie", "eglise"]),
        // Offices and services
        Trade("drafting-compass", indigo, ["architect", "arquitect", "architekt"]),
        Trade("scale", amber, ["advocat", "advocaat", "notaris", "lawyer", "attorney", "rechtsanwalt", "avocat", "juridisch", "abogad"], words: ["legal", "law"]),
        Trade("calculator", green, ["accountant", "boekhoud", "administratiekantoor", "bookkeep", "accounting", "belastingadvies", "steuerberat", "comptable"], words: ["tax"]),
        Trade("landmark", blue, ["gemeente", "belastingdienst", "provincie", "ministerie", "municipal", "kamer van koophandel", "city of", "rabobank", "abn amro", "sparkasse"], words: ["bank", "kvk", "irs"]),
        Trade("shield", green, ["verzeker", "insurance", "versicherung", "assurance", "beveilig", "security", "seguros"]),
        Trade("server", indigo, ["hosting", "datacenter", "data center", "domeinnaam", "transip"], words: ["servers"]),
        Trade("cloud", sky, ["microsoft", "google", "adobe", "dropbox", "saas"], words: ["cloud", "aws"]),
        Trade("code", indigo, ["software", "webdesign", "webdevelop", "internetbureau", "automatisering", "digital", "developer", "informatik", "webbureau"], words: ["ict", "web", "app", "apps", "tech"]),
        Trade("smartphone", sky, ["telecom", "telefoon", "vodafone", "t-mobile", "verizon", "telekom", "at&t"], words: ["bel", "kpn", "odido", "ziggo", "mobile"]),
        Trade("zap", amber, ["energie", "energy", "elektr", "electric", "stroom", "vattenfall", "eneco", "greenchoice"], words: ["essent", "power", "solar"]),
        Trade("droplets", sky, ["waterbedrijf", "waterschap", "vitens", "zwembad", "swimming"], words: ["water"]),
        Trade("recycle", green, ["recycl", "afval", "waste", "milieu"]),
        Trade("house", teal, ["makelaar", "makelaardij", "real estate", "realtor", "immobilien", "immobilier", "woningcorporatie", "housing", "inmobiliaria"]),
        Trade("building-2", blue, ["gebouw", "vastgoed", "beheer", "property", "properties", "kantoor", "workspace", "coworking", "office", "verhuur"]),
        Trade("briefcase", indigo, ["consult", "adviesbureau", "advisory", "advies", "uitzendbureau", "recruit", "detachering", "beratung", "conseil", "staffing"]),
        // Outdoors
        Trade("sprout", green, ["hovenier", "tuincentrum", "tuinier", "tuinontwerp", "garden", "gartnerei", "jardin", "kwekerij", "groenvoorziening", "landscap"], words: ["tuin", "tuinen"]),
        Trade("tractor", green, ["boerderij", "landbouw", "akkerbouw", "agrarisch", "melkvee", "bauernhof", "agricult"], words: ["farm", "farms", "ranch"]),
    ]
}
