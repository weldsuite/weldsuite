//! Pick lists on the real tenant schema: what a refused, repeated or
//! cancelled one leaves behind. Skipped without `WELDSUITE_TEST_TENANT_URL`.
//! The database is shared: fresh ids, nothing truncated or assumed empty.

#![allow(clippy::disallowed_methods, reason = "test fixtures")]

use weldsuite_db::PgPool;

use crate::picking::{
    Confirm, Generate, PickError, cancel, complete, confirm, generate, pack, ship,
};

struct Order {
    db: PgPool,
    tag: String,
}

impl Order {
    /// An order with one line per entry of `lines`, all of one product, which
    /// has `on_hand` units in one place.
    async fn new(on_hand: i32, lines: &[i32]) -> Option<Self> {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return None;
        };
        let order = Self {
            db: weldsuite_db::master_pool(&url, 4).expect("tenant pool"),
            tag: weldsuite_kit::generate_id(""),
        };
        for sql in [
            "insert into products (id, name, slug, sku) values ($1, $1, $1, $1)",
            "insert into warehouses (id, name) values ($1, $1)",
            "insert into orders (id, order_number, fulfillment_status) values ($1, $1, 'unfulfilled')",
        ] {
            sqlx::query(sql)
                .bind(&order.tag)
                .execute(&order.db)
                .await
                .expect(sql);
        }
        sqlx::query("insert into inventory (id, product_id, warehouse_id, quantity_on_hand, quantity_allocated) values ($1, $1, $1, $2, 0)")
            .bind(&order.tag)
            .bind(on_hand)
            .execute(&order.db)
            .await
            .expect("inventory");
        for (index, quantity) in lines.iter().enumerate() {
            sqlx::query("insert into order_items (id, order_id, product_id, sku, name, quantity, unit_price, total) values ($1, $2, $2, $2, $2, $3, 1, 1)")
                .bind(format!("{index}{}", order.tag))
                .bind(&order.tag)
                .bind(quantity)
                .execute(&order.db)
                .await
                .expect("order item");
        }
        Some(order)
    }

    async fn generate(&self) -> Result<String, PickError> {
        let params = Generate {
            order_id: self.tag.clone(),
            warehouse_id: Some(self.tag.clone()),
            assigned_to: None,
            assigned_to_name: None,
            priority: None,
            created_by: "user_test".to_owned(),
            round: None,
        };
        let made = generate(&self.db, &params).await?;
        Ok(made["id"].as_str().expect("id").to_owned())
    }

    /// Pick every line in full and pack the list.
    async fn pick_and_pack(&self, list: &str) {
        let items: Vec<(String, i32)> = sqlx::query_as(
            "select id, quantity_required from pick_list_items where pick_list_id = $1",
        )
        .bind(list)
        .fetch_all(&self.db)
        .await
        .expect("lines");
        for (item_id, quantity) in items {
            let line = Confirm {
                pick_list_id: list.to_owned(),
                item_id,
                quantity: i64::from(quantity),
                product_barcode: self.tag.clone(),
                location_barcode: None,
                short: false,
                user_id: "user_test".to_owned(),
            };
            confirm(&self.db, &line).await.expect("confirm");
        }
        complete(&self.db, list, "user_test")
            .await
            .expect("complete");
        pack(&self.db, list, "user_test").await.expect("pack");
    }

    /// On hand and allocated.
    async fn stock(&self) -> (i32, i32) {
        sqlx::query_as("select quantity_on_hand, quantity_allocated from inventory where id = $1")
            .bind(&self.tag)
            .fetch_one(&self.db)
            .await
            .expect("stock")
    }

    async fn status(&self) -> String {
        let (status,): (String,) =
            sqlx::query_as("select fulfillment_status from orders where id = $1")
                .bind(&self.tag)
                .fetch_one(&self.db)
                .await
                .expect("order");
        status
    }
}

#[tokio::test]
async fn a_refused_pick_list_leaves_nothing_behind() {
    // Each line fits on its own; together they ask for one unit too many.
    let Some(order) = Order::new(5, &[3, 3]).await else {
        return;
    };
    for _ in 0..2 {
        let refused = order.generate().await.expect_err("not enough stock");
        assert!(refused.to_string().contains("Insufficient"), "{refused}");
    }
    assert_eq!(order.stock().await, (5, 0));
    assert_eq!(order.status().await, "unfulfilled");
}

#[tokio::test]
async fn two_people_making_a_pick_list_get_one() {
    let Some(order) = Order::new(20, &[3, 3]).await else {
        return;
    };
    let (first, second) = tokio::join!(order.generate(), order.generate());
    assert_eq!(usize::from(first.is_ok()) + usize::from(second.is_ok()), 1);
    assert_eq!(order.stock().await, (20, 6));
}

#[tokio::test]
async fn shipping_twice_takes_the_stock_once() {
    let Some(order) = Order::new(6, &[2]).await else {
        return;
    };
    let list = order.generate().await.expect("pick list");
    order.pick_and_pack(&list).await;
    let (first, second) = tokio::join!(
        ship(&order.db, &list, "user_test"),
        ship(&order.db, &list, "user_test"),
    );
    let (first, second) = (first.expect("ship"), second.expect("ship"));
    assert_eq!(
        first.expect("list")["shipmentId"],
        second.expect("list")["shipmentId"]
    );
    assert_eq!(order.stock().await, (4, 0));
    assert_eq!(order.status().await, "fulfilled");
}

#[tokio::test]
async fn cancelling_a_pick_list_opens_its_order_again() {
    let Some(order) = Order::new(6, &[2]).await else {
        return;
    };
    let list = order.generate().await.expect("pick list");
    assert_eq!(order.status().await, "picking");
    cancel(&order.db, &list).await.expect("cancel");
    assert_eq!(order.stock().await, (6, 0));
    assert_eq!(order.status().await, "unfulfilled");
    order.generate().await.expect("a new pick list");
}
