package controllers

import (
	"fanuc-backend/models"
	"fanuc-backend/services"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"testing"
)

func paypalStockTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { sqlDB.Close() })
	for _, sql := range []string{
		"CREATE TABLE products (id INTEGER PRIMARY KEY, stock_quantity INTEGER)",
		"CREATE TABLE orders (id INTEGER PRIMARY KEY, payment_status TEXT, payment_id TEXT, payment_method TEXT, status TEXT, total_amount REAL, currency TEXT, order_number TEXT, updated_at DATETIME)",
		"CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id INTEGER, product_id INTEGER, quantity INTEGER)",
		"CREATE TABLE payment_transactions (id INTEGER PRIMARY KEY, order_id INTEGER, transaction_id TEXT UNIQUE, payment_method TEXT, amount REAL, currency TEXT, status TEXT, payer_id TEXT, payer_email TEXT, payment_data TEXT, created_at DATETIME, updated_at DATETIME)",
	} {
		if err := db.Exec(sql).Error; err != nil {
			t.Fatal(err)
		}
	}
	return db
}

func TestPayPalStockAtomicity(t *testing.T) {
	db := paypalStockTestDB(t)
	db.Exec("INSERT INTO products VALUES (1, 5), (2, 1)")
	db.Exec("INSERT INTO orders (id, payment_status, status, total_amount, currency, order_number) VALUES (1, 'pending', 'pending', 100, 'USD', 'test-order')")
	db.Exec("INSERT INTO order_items VALUES (1, 1, 1, 2), (2, 1, 2, 2)")
	details := &services.PayPalOrderDetails{Status: "COMPLETED", CaptureID: "test-capture", OrderID: "test-payment", Amount: 100, Currency: "USD", ReferenceID: "test-order"}
	if finalizePaidOrder(db, 1, details) == nil {
		t.Fatal("insufficient stock must fail")
	}
	var stock int
	db.Raw("SELECT stock_quantity FROM products WHERE id = 1").Scan(&stock)
	if stock != 5 {
		t.Fatal("stock deduction was not rolled back")
	}
	var count int64
	db.Model(&models.PaymentTransaction{}).Count(&count)
	if count != 0 {
		t.Fatal("failed finalization persisted a payment")
	}
	db.Exec("UPDATE products SET stock_quantity = 3 WHERE id = 2")
	if err := finalizePaidOrder(db, 1, details); err != nil {
		t.Fatal(err)
	}
	if err := finalizePaidOrder(db, 1, details); err != nil {
		t.Fatal(err)
	}
	db.Raw("SELECT stock_quantity FROM products WHERE id = 1").Scan(&stock)
	if stock != 3 {
		t.Fatal("retry deducted stock twice")
	}
	db.Model(&models.PaymentTransaction{}).Count(&count)
	if count != 1 {
		t.Fatal("retry created duplicate payment")
	}
	db.Exec("INSERT INTO orders (id, payment_status, status, total_amount, currency, order_number) VALUES (2, 'pending', 'pending', 100, 'USD', 'test-order')")
	db.Exec("INSERT INTO order_items VALUES (3, 2, 1, 1)")
	if finalizePaidOrder(db, 2, details) == nil {
		t.Fatal("another order must not reuse a capture")
	}
	db.Raw("SELECT stock_quantity FROM products WHERE id = 1").Scan(&stock)
	if stock != 3 {
		t.Fatal("duplicate capture changed stock")
	}
}
