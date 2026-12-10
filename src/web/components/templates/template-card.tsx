import type { Template } from "@shared/api.ts";
import { Link } from "@tanstack/react-router";
import { CopyPlusIcon, PencilIcon, StarIcon, Trash2Icon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { summarizeFilters } from "@/lib/filter-summary";

interface TemplateCardProps {
  template: Template;
  onDelete?: (template: Template) => void;
  /** admins: whose template it is */
  person?: string | undefined;
  /** admins, on an admin's template that isn't the default yet */
  onMakeDefault?: ((template: Template) => void) | undefined;
}

export function TemplateCard({ template, onDelete, person, onMakeDefault }: TemplateCardProps) {
  return (
    <Card size="sm" className="h-full">
      <CardHeader>
        <CardTitle>{template.name}</CardTitle>
        {template.description && <CardDescription>{template.description}</CardDescription>}
        {(template.builtin || template.isDefault) && (
          <CardAction className="flex">
            {template.builtin ? (
              <Badge variant="outline">Built-in</Badge>
            ) : (
              <Badge title="New users start with a copy of this template">
                <StarIcon data-icon="inline-start" aria-hidden />
                Default
              </Badge>
            )}
          </CardAction>
        )}
        {person && <CardDescription>Person: {person}</CardDescription>}
      </CardHeader>
      <CardContent className="flex-1">
        <ul className="flex flex-wrap gap-1.5" aria-label="Summary">
          {summarizeFilters(template.filters).map((fact) => (
            <li key={fact}>
              <Badge variant="secondary">{fact}</Badge>
            </li>
          ))}
        </ul>
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<Link to="/templates/new" search={{ from: template.id }} />}
        >
          <CopyPlusIcon data-icon="inline-start" aria-hidden />
          Duplicate
        </Button>
        {!template.builtin && (
          <>
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<Link to="/templates/$templateId" params={{ templateId: template.id }} />}
            >
              <PencilIcon data-icon="inline-start" aria-hidden />
              Edit
            </Button>
            {onMakeDefault && !template.isDefault && (
              <Button
                variant="outline"
                size="sm"
                title="New users start with a copy of the default template"
                onClick={() => onMakeDefault(template)}
              >
                <StarIcon data-icon="inline-start" aria-hidden />
                Make default
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto text-destructive"
              onClick={() => onDelete?.(template)}
            >
              <Trash2Icon data-icon="inline-start" aria-hidden />
              Delete
            </Button>
          </>
        )}
      </CardFooter>
    </Card>
  );
}
