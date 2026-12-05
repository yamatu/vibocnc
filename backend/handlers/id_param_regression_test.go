package handlers

import (
	"net/http/httptest"
	"strconv"
	"testing"

	"fanuc-backend/models"
	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// TestContactInvalidIDParam locks in the ParseUint contract for the admin
// contact endpoints: a non-numeric path id must answer 400 instead of letting
// MySQL coerce "1abc" to 1 and returning an unrelated record.
func TestContactInvalidIDParam(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	sqlDB.SetMaxOpenConns(1)
	defer sqlDB.Close()
	if err := db.AutoMigrate(&models.ContactMessage{}); err != nil {
		t.Fatal(err)
	}

	h := NewContactHandler(db)
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.GET("/messages/:id", h.GetContact)
	router.PUT("/messages/:id", h.UpdateContactStatus)
	router.DELETE("/messages/:id", h.DeleteContact)
	router.POST("/messages/:id/retry", h.RetryContactNotification)

	for _, path := range []string{"/messages/1abc", "/messages/abc", "/messages/1%20OR%201"} {
		for _, route := range []struct {
			method string
			url    string
		}{
			{"GET", path},
			{"PUT", path},
			{"DELETE", path},
			{"POST", path + "/retry"},
		} {
			writer := httptest.NewRecorder()
			req := httptest.NewRequest(route.method, route.url, nil)
			req.Header.Set("Content-Type", "application/json")
			router.ServeHTTP(writer, req)
			if writer.Code != 400 {
				t.Fatalf("%s %s = %d, want 400 (%s)", route.method, route.url, writer.Code, writer.Body.String())
			}
		}
	}

	writer := httptest.NewRecorder()
	router.ServeHTTP(writer, httptest.NewRequest("GET", "/messages/999999", nil))
	if writer.Code != 404 {
		t.Fatalf("missing id = %d, want 404", writer.Code)
	}

	message := models.ContactMessage{Name: "Regression", Email: "regression@example.invalid", Subject: "ID param", Message: "Test only"}
	if err := db.Create(&message).Error; err != nil {
		t.Fatal(err)
	}
	writer = httptest.NewRecorder()
	router.ServeHTTP(writer, httptest.NewRequest("GET", "/messages/"+strconv.FormatUint(uint64(message.ID), 10), nil))
	if writer.Code != 200 {
		t.Fatalf("existing id = %d, want 200 (%s)", writer.Code, writer.Body.String())
	}
}
