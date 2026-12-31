//! A price list with a clear header, read without a model.

use super::Listed;

/// The header words each column is known by.
const COLUMNS: [(&str, &[&str]); 7] = [
    (
        "name",
        &[
            "name",
            "product",
            "productname",
            "naam",
            "productnaam",
            "title",
            "titel",
            "nombre",
            "nom",
        ],
    ),
    (
        "sku",
        &[
            "sku",
            "article",
            "articlenumber",
            "artikel",
            "artikelnummer",
            "artnr",
            "itemnumber",
            "reference",
            "ref",
            "referencia",
        ],
    ),
    ("barcode", &["barcode", "ean", "gtin", "upc", "eancode"]),
    (
        "cost",
        &[
            "cost",
            "costprice",
            "purchaseprice",
            "purchase",
            "buyprice",
            "inkoop",
            "inkoopprijs",
            "coste",
            "prixachat",
        ],
    ),
    (
        "price",
        &[
            "price",
            "salesprice",
            "sellingprice",
            "retailprice",
            "verkoopprijs",
            "prijs",
            "rrp",
            "precio",
            "prix",
        ],
    ),
    (
        "description",
        &["description", "omschrijving", "beschrijving", "descripcion"],
    ),
    (
        "category",
        &["category", "categorie", "group", "groep", "categoria"],
    ),
];

fn key(header: &str) -> String {
    header
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// The rows of a delimited text, quotes and line breaks in quotes included.
fn rows(text: &str, delimiter: char) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if quoted {
            if c == '"' && chars.peek() == Some(&'"') {
                field.push('"');
                chars.next();
            } else if c == '"' {
                quoted = false;
            } else {
                field.push(c);
            }
        } else if c == '"' && field.trim().is_empty() {
            field.clear();
            quoted = true;
        } else if c == delimiter {
            row.push(std::mem::take(&mut field));
        } else if c == '\n' {
            row.push(std::mem::take(&mut field));
            out.push(std::mem::take(&mut row));
        } else if c != '\r' {
            field.push(c);
        }
    }
    row.push(field);
    out.push(row);
    out.retain(|row| row.iter().any(|field| !field.trim().is_empty()));
    out
}

/// The products of a list whose first line names a product column and at least
/// one of number, barcode or a price; `None` when it is not such a list.
pub(super) fn csv(text: &str) -> Option<Vec<Listed>> {
    let first = text.lines().find(|line| !line.trim().is_empty())?;
    let delimiter = [';', '\t', ',']
        .into_iter()
        .max_by_key(|d| first.matches(*d).count())
        .filter(|d| first.contains(*d))?;
    let mut rows = rows(text, delimiter).into_iter();
    let header: Vec<String> = rows.next()?.iter().map(|h| key(h)).collect();
    let column = |wanted: &str| {
        let (_, names) = COLUMNS.iter().find(|(column, _)| *column == wanted)?;
        header.iter().position(|h| names.contains(&h.as_str()))
    };
    let name = column("name")?;
    let [sku, barcode, cost, price] = ["sku", "barcode", "cost", "price"].map(column);
    if [sku, barcode, cost, price].iter().all(Option::is_none) {
        return None;
    }
    let [description, category] = ["description", "category"].map(column);
    Some(
        rows.filter_map(|row| {
            let at = |index: Option<usize>| {
                index
                    .and_then(|i| row.get(i))
                    .map(|v| v.trim())
                    .filter(|v| !v.is_empty())
                    .map(str::to_owned)
            };
            Some(Listed {
                name: at(Some(name))?,
                sku: at(sku),
                barcode: at(barcode),
                cost: at(cost)
                    .as_deref()
                    .and_then(crate::assistant::text::cents_of),
                price: at(price)
                    .as_deref()
                    .and_then(crate::assistant::text::cents_of),
                description: at(description),
                category: at(category),
            })
        })
        .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_list_with_a_clear_header_is_read_without_a_model() {
        let list = "Naam;Artikelnummer;Inkoopprijs;Omschrijving\r\n\"Bowl; blue\";BB-1;4,50;\"Says \"\"hi\"\"\"\n;x;1;\nCup;;2;\n";
        let rows = csv(list).expect("read");
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].name, "Bowl; blue");
        assert_eq!(rows[0].cost, Some(450));
        assert_eq!(rows[0].description.as_deref(), Some("Says \"hi\""));
        assert_eq!(rows[1].sku, None);
    }

    #[test]
    fn words_are_not_a_list() {
        assert!(csv("Hello, here are our new things, see below").is_none());
        assert!(csv("name,colour\nBowl,blue").is_none());
    }
}
