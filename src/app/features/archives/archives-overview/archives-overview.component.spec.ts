import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ArchivesOverviewComponent } from './archives-overview.component';

describe('ArchivesOverviewComponent', () => {
  let component: ArchivesOverviewComponent;
  let fixture: ComponentFixture<ArchivesOverviewComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ArchivesOverviewComponent]
    })
    .compileComponents();
    
    fixture = TestBed.createComponent(ArchivesOverviewComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
