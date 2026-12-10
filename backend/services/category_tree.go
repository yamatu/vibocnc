package services

import (
	"fanuc-backend/models"
	"sort"
	"strings"
	"time"
)

// CategoryNode is a JSON-friendly representation of Category with computed path and deep children.
// It intentionally omits heavy product relations while retaining lightweight translations.
type CategoryNode struct {
	ID          uint   `json:"id"`
	Name        string `json:"name"`
	Slug        string `json:"slug"`
	Path        string `json:"path"`
	Description string `json:"description"`
	ImageURL    string `json:"image_url"`
	ParentID    *uint  `json:"parent_id"`
	SortOrder   int    `json:"sort_order"`
	IsActive    bool   `json:"is_active"`
	// ProductCount is the number of active products in this node and all of
	// its descendants. Populated by AttachCategoryProductCounts.
	ProductCount int64                        `json:"product_count"`
	CreatedAt    time.Time                    `json:"created_at"`
	UpdatedAt    time.Time                    `json:"updated_at"`
	Translations []models.CategoryTranslation `json:"translations,omitempty"`
	Children     []CategoryNode               `json:"children,omitempty"`
}

// categorySort sorts categories by sort_order then name.
func categorySort(a, b models.Category) bool {
	if a.SortOrder != b.SortOrder {
		return a.SortOrder < b.SortOrder
	}
	return strings.ToLower(a.Name) < strings.ToLower(b.Name)
}

func buildNode(c models.Category, path string, children []CategoryNode) CategoryNode {
	return CategoryNode{
		ID:           c.ID,
		Name:         c.Name,
		Slug:         c.Slug,
		Path:         path,
		Description:  c.Description,
		ImageURL:     c.ImageURL,
		ParentID:     c.ParentID,
		SortOrder:    c.SortOrder,
		IsActive:     c.IsActive,
		CreatedAt:    c.CreatedAt,
		UpdatedAt:    c.UpdatedAt,
		Translations: c.Translations,
		Children:     children,
	}
}

// BuildCategoryTree builds a full-depth tree from a flat list of categories.
// The input list should contain all categories you want included (e.g. filtered by is_active).
func BuildCategoryTree(categories []models.Category) []CategoryNode {
	childrenByParent := map[uint][]models.Category{}
	roots := make([]models.Category, 0)

	for _, c := range categories {
		if c.ParentID == nil {
			roots = append(roots, c)
			continue
		}
		childrenByParent[*c.ParentID] = append(childrenByParent[*c.ParentID], c)
	}

	sort.Slice(roots, func(i, j int) bool { return categorySort(roots[i], roots[j]) })

	var walk func(cat models.Category, parentPath string) CategoryNode
	walk = func(cat models.Category, parentPath string) CategoryNode {
		path := cat.Slug
		if parentPath != "" {
			path = parentPath + "/" + cat.Slug
		}

		kids := childrenByParent[cat.ID]
		sort.Slice(kids, func(i, j int) bool { return categorySort(kids[i], kids[j]) })
		childNodes := make([]CategoryNode, 0, len(kids))
		for _, k := range kids {
			childNodes = append(childNodes, walk(k, path))
		}
		return buildNode(cat, path, childNodes)
	}

	out := make([]CategoryNode, 0, len(roots))
	for _, r := range roots {
		out = append(out, walk(r, ""))
	}
	return out
}

// FlattenCategoryTree flattens a tree (preorder) into a slice.
func FlattenCategoryTree(tree []CategoryNode) []CategoryNode {
	out := make([]CategoryNode, 0)
	var walk func(nodes []CategoryNode)
	walk = func(nodes []CategoryNode) {
		for _, n := range nodes {
			out = append(out, n)
			if len(n.Children) > 0 {
				walk(n.Children)
			}
		}
	}
	walk(tree)
	return out
}

// AttachCategoryProductCounts fills each node's ProductCount with its direct
// count plus all descendants, so storefront listings can sort and label
// brands without issuing one request per category.
func AttachCategoryProductCounts(tree []CategoryNode, directCounts map[uint]int64) {
	var walk func(node *CategoryNode) int64
	walk = func(node *CategoryNode) int64 {
		total := directCounts[node.ID]
		for index := range node.Children {
			total += walk(&node.Children[index])
		}
		node.ProductCount = total
		return total
	}
	for index := range tree {
		walk(&tree[index])
	}
}


// LiteCategoryTranslation carries only the localized display name needed by
// storefront navigation menus, sidebars and breadcrumbs.
type LiteCategoryTranslation struct {
	LanguageCode string `json:"language_code"`
	Name         string `json:"name"`
	Slug         string `json:"slug,omitempty"`
}

// LiteCategoryNode is a compact projection of CategoryNode used by ?lite=1
// storefront requests, omitting long SEO descriptions and timestamp metadata.
type LiteCategoryNode struct {
	ID           uint                      `json:"id"`
	Name         string                    `json:"name"`
	Slug         string                    `json:"slug"`
	Path         string                    `json:"path"`
	ParentID     *uint                     `json:"parent_id,omitempty"`
	SortOrder    int                       `json:"sort_order,omitempty"`
	ProductCount int64                     `json:"product_count,omitempty"`
	Translations []LiteCategoryTranslation `json:"translations,omitempty"`
	Children     []LiteCategoryNode        `json:"children,omitempty"`
}

// ToLiteCategoryTree converts a full CategoryNode tree into compact navigation nodes.
func ToLiteCategoryTree(tree []CategoryNode) []LiteCategoryNode {
	out := make([]LiteCategoryNode, 0, len(tree))
	for _, n := range tree {
		var trs []LiteCategoryTranslation
		if len(n.Translations) > 0 {
			trs = make([]LiteCategoryTranslation, 0, len(n.Translations))
			for _, t := range n.Translations {
				if strings.TrimSpace(t.Name) == "" {
					continue
				}
				trs = append(trs, LiteCategoryTranslation{
					LanguageCode: t.LanguageCode,
					Name:         t.Name,
					Slug:         t.Slug,
				})
			}
		}
		var kids []LiteCategoryNode
		if len(n.Children) > 0 {
			kids = ToLiteCategoryTree(n.Children)
		}
		out = append(out, LiteCategoryNode{
			ID:           n.ID,
			Name:         n.Name,
			Slug:         n.Slug,
			Path:         n.Path,
			ParentID:     n.ParentID,
			SortOrder:    n.SortOrder,
			ProductCount: n.ProductCount,
			Translations: trs,
			Children:     kids,
		})
	}
	return out
}

// FlattenLiteCategoryTree flattens a compact category tree (preorder) without repeating subtrees.
func FlattenLiteCategoryTree(tree []LiteCategoryNode) []LiteCategoryNode {
	out := make([]LiteCategoryNode, 0)
	var walk func(nodes []LiteCategoryNode)
	walk = func(nodes []LiteCategoryNode) {
		for _, n := range nodes {
			flatNode := n
			flatNode.Children = nil
			out = append(out, flatNode)
			if len(n.Children) > 0 {
				walk(n.Children)
			}
		}
	}
	walk(tree)
	return out
}
