package controllers

import (
	"errors"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"fanuc-backend/config"
	"fanuc-backend/models"
	"fanuc-backend/services"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)

func orderCookieName(order models.Order) string {
	return fmt.Sprintf("order_access_%d", order.ID)
}

func setOrderAccessCookie(c *gin.Context, order models.Order) error {
	secret := os.Getenv("JWT_SECRET")
	if secret == "" {
		return errors.New("order access signing unavailable")
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{
		Subject:   strconv.FormatUint(uint64(order.ID), 10),
		Audience:  jwt.ClaimStrings{"order-access"},
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(30 * 24 * time.Hour)),
	})
	signed, err := token.SignedString([]byte(secret))
	if err != nil {
		return err
	}
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(orderCookieName(order), signed, 30*24*3600, "/api/v1/orders", "", true, true)
	return nil
}

func canAccessOrder(c *gin.Context, order models.Order) bool {
	if id, exists := c.Get("customer_id"); exists && order.CustomerID != nil && id == *order.CustomerID {
		return true
	}
	cookie, err := c.Cookie(orderCookieName(order))
	if err != nil {
		return false
	}
	secret := os.Getenv("JWT_SECRET")
	if secret == "" {
		return false
	}
	claims := &jwt.RegisteredClaims{}
	token, err := jwt.ParseWithClaims(cookie, claims, func(token *jwt.Token) (interface{}, error) {
		return []byte(secret), nil
	}, jwt.WithValidMethods([]string{"HS256"}), jwt.WithAudience("order-access"))
	return err == nil && token != nil && token.Valid && claims.ExpiresAt != nil && claims.Subject == strconv.FormatUint(uint64(order.ID), 10)
}

func (oc *OrderController) SendOrderAccessCode(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	var req struct {
		Email string `json:"email" binding:"required,email"`
	}
	if c.ShouldBindJSON(&req) != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Enter the email used for this order"})
		return
	}
	var order models.Order
	err := config.DB.Where("order_number = ? AND LOWER(customer_email) = ?", c.Param("orderNumber"), strings.ToLower(strings.TrimSpace(req.Email))).First(&order).Error
	if err == nil {
		purpose := services.VerificationPurpose(fmt.Sprintf("order_access_%d", order.ID))
		if err := services.CreateAndSendVerificationCode(config.DB, order.CustomerEmail, purpose); err != nil {
			c.JSON(http.StatusServiceUnavailable, gin.H{"message": "Unable to send verification code. Please wait and retry or contact support."})
			return
		}
	}
	c.JSON(http.StatusAccepted, gin.H{"message": "If the order and email match, a verification code will be sent."})
}

func (oc *OrderController) VerifyOrderAccess(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	var req struct {
		Email string `json:"email" binding:"required,email"`
		Code  string `json:"code" binding:"required,len=6"`
	}
	if c.ShouldBindJSON(&req) != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Enter your order email and six-digit code"})
		return
	}
	var order models.Order
	err := config.DB.Where("order_number = ? AND LOWER(customer_email) = ?", c.Param("orderNumber"), strings.ToLower(strings.TrimSpace(req.Email))).First(&order).Error
	if err != nil {
		c.JSON(http.StatusForbidden, gin.H{"message": "Invalid or expired verification"})
		return
	}
	purpose := services.VerificationPurpose(fmt.Sprintf("order_access_%d", order.ID))
	if services.VerifyEmailCode(config.DB, order.CustomerEmail, purpose, req.Code) != nil {
		c.JSON(http.StatusForbidden, gin.H{"message": "Invalid or expired verification"})
		return
	}
	if setOrderAccessCookie(c, order) != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"message": "Order access unavailable"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}
