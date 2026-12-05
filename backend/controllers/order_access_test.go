package controllers

import (
	"fanuc-backend/models"
	"github.com/gin-gonic/gin"
	"net/http/httptest"
	"testing"
)

func TestOrderAccessIsolation(t *testing.T) {
	t.Setenv("JWT_SECRET", "test-only-order-access-signing-value")
	gin.SetMode(gin.TestMode)
	ownerID := uint(7)
	order := models.Order{ID: 42, CustomerID: &ownerID}
	writer := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(writer)
	context.Request = httptest.NewRequest("GET", "/api/v1/orders/track/test", nil)
	if canAccessOrder(context, order) {
		t.Fatal("anonymous request must be denied")
	}
	context.Set("customer_id", uint(8))
	if canAccessOrder(context, order) {
		t.Fatal("different customer must be denied")
	}
	context.Set("customer_id", ownerID)
	if !canAccessOrder(context, order) {
		t.Fatal("owner must be allowed")
	}
	context.Set("customer_id", uint(8))
	if err := setOrderAccessCookie(context, order); err != nil {
		t.Fatal(err)
	}
	cookies := writer.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].Secure || !cookies[0].HttpOnly {
		t.Fatal("secure HttpOnly cookie required")
	}
	context.Request.AddCookie(cookies[0])
	if !canAccessOrder(context, order) {
		t.Fatal("valid guest access must be allowed")
	}
	if canAccessOrder(context, models.Order{ID: 43}) {
		t.Fatal("cookie must be scoped to its order")
	}
	cookies[0].Value += "tampered"
	context.Request.Header.Del("Cookie")
	context.Request.AddCookie(cookies[0])
	if canAccessOrder(context, order) {
		t.Fatal("tampered access must be denied")
	}
}
